using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Automation;
using System.Threading.Tasks;

partial class Pilot {
    sealed class Reply {
        public string id {get;set;}
        public string userName {get;set;}
        public string userId {get;set;}
        public string text {get;set;}
    }
    sealed class Replies {
        public Reply[] comments {get;set;}
        public string nextCursor {get;set;}
        public bool hasMore {get;set;}
    }
    string watchedNote;
    Action<Update> onDiscussion;
    void WatchDiscussion(string id){
        if(watchedNote==id)return;
        watchedNote=id;
        reconnecting=false;
        StartLive();
    }
    void EndDiscussion(){
        onDiscussion=null;
        WatchDiscussion(null);
        UI<StackPanel>("Discussion").Children.Clear();
    }
    async void CountExport(Note note){
        try{
            await ApiAsync<object>("POST","/api/notes/"+Uri.EscapeDataString(note.id)+"/download");
        }catch(Exception){ /* Offline exports still succeed. */ }
    }
    void ShowDiscussion(Note note){
        EndDiscussion();
        var panel=UI<StackPanel>("Discussion");
        var owner=session==null?null:session.user;
        var path="/api/notes/"+Uri.EscapeDataString(note.id);
        var stats=MutedText("");
        var status=MutedText("");
        var like=new Button{Content="Like",Margin=new Thickness(0,8,0,0)};
        var rows=new StackPanel();
        var visible=new Dictionary<string,StackPanel>();
        var removed=new HashSet<string>();
        Action<Update> receive=null;
        Func<bool> active=()=>onDiscussion==receive;
        Action<string> remove=id=>{
            removed.Add(id);
            StackPanel row;
            if(visible.TryGetValue(id,out row)){rows.Children.Remove(row);visible.Remove(id);}
        };
        Action<Reply,bool> append=(reply,first)=>{
            if(reply==null||String.IsNullOrEmpty(reply.id)||removed.Contains(reply.id)||visible.ContainsKey(reply.id))return;
            var row=new StackPanel{Margin=new Thickness(0,10,0,4)};
            visible.Add(reply.id,row);
            row.Children.Add(HeadingText(reply.userName??"Student",14));
            row.Children.Add(MutedText(reply.text,15));
            if(owner!=null && owner.uid==reply.userId){
                var delete=new Button{Content="Delete comment",HorizontalAlignment=HorizontalAlignment.Left};
                bool confirm=false;
                delete.Click+=async delegate{
                    if(!confirm){confirm=true;delete.Content="Confirm deletion";return;}
                    delete.IsEnabled=false;
                    try{
                        await ApiAsync<object>("DELETE",path+"/comments/"+Uri.EscapeDataString(reply.id),null,true);
                        remove(reply.id);
                    }catch(Exception){delete.IsEnabled=true;status.Text="Couldn’t delete this comment. Try again.";}
                };
                row.Children.Add(delete);
            }
            rows.Children.Insert(first?0:rows.Children.Count,row);
        };
        bool liked=false,loaded=false;
        receive=change=>{
            if(change.liked.HasValue){
                liked=change.liked.Value;
                like.Content=liked?"Unlike":"Like";
                loaded=true;
            }
            if(change.comment!=null){append(change.comment,true);status.Text="";}
            if(change.removed!=null)remove(change.removed);
            if(change.likeCount.HasValue || change.downloadCount.HasValue)UpdateRanking(note.id,change);
            note.likeCount=change.likeCount??note.likeCount;
            note.downloadCount=change.downloadCount??note.downloadCount;
            note.bookmarkCount=change.bookmarkCount??note.bookmarkCount;
            stats.Text=note.uploaderName+" · "+note.likeCount+" likes · "+note.bookmarkCount+" saved · "+note.downloadCount+" downloads";
        };
        onDiscussion=receive;
        receive(new Update());
        panel.Children.Add(stats);
        panel.Children.Add(status);
        if(owner!=null){
            Func<Task> react=async ()=>{
                like.IsEnabled=false;
                try{
                    var result=loaded?await ApiAsync<Update>("POST",path+"/like",new {liked=!liked},true)
                        :await ApiAsync<Update>("GET",path+"/engagement",null,true);
                    if(active()){receive(result);status.Text="";}
                }catch(Exception){
                    if(!loaded)like.Content="Retry loading like";
                    status.Text="Couldn’t confirm your like. Check your connection.";
                }finally{like.IsEnabled=true;}
            };
            like.Click+=async delegate{await react();};
            panel.Children.Add(like);
            LoadReaction(react);
        }else panel.Children.Add(MutedText("Sign in from your profile to like or comment."));
        panel.Children.Add(HeadingText("Comments",18));
        panel.Children.Add(rows);
        var more=new Button{Content="Show comments",Margin=new Thickness(0,8,0,8)};
        string cursor="";
        more.Click+=async delegate{
            WatchDiscussion(note.id);
            more.IsEnabled=false;
            more.Content="Loading…";
            try{
                var result=await ApiAsync<Replies>("GET",path+"/comments?paginated=true&limit=20&cursor="+Uri.EscapeDataString(cursor));
                if(!active())return;
                foreach(var item in result.comments)append(item,false);
                status.Text=visible.Count==0?"No comments yet":"";
                cursor=result.nextCursor??"";
                more.Visibility=result.hasMore?Visibility.Visible:Visibility.Collapsed;
                more.Content="Load more comments";
            }catch(Exception){more.Content="Retry loading comments";}
            finally{more.IsEnabled=true;}
        };
        panel.Children.Add(more);
        if(owner!=null){
            var input=new TextBox{AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MaxLines=5,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
            AutomationProperties.SetName(input,"Write a public comment");
            panel.Children.Add(MutedText("Write a public comment"));
            panel.Children.Add(InputBox(input));
            var post=new Button{Content="Post comment",Margin=new Thickness(0,6,0,12)};
            string draft=null,requestId=null;
            post.Click+=async delegate{
                string text=input.Text.Trim();
                if(text.Length==0){status.Text="Enter a comment.";return;}
                if(text!=draft){draft=text;requestId=Guid.NewGuid().ToString("N");}
                post.IsEnabled=false;
                try{
                    var reply=await ApiAsync<Reply>("POST",path+"/comments",new {text,requestId},true);
                    if(!active())return;
                    append(reply,true);
                    draft=null;
                    if(input.Text.Trim()==text)input.Clear();
                    status.Text="Comment posted";
                }catch(Exception){status.Text="Couldn’t confirm your comment. Try again.";}
                finally{post.IsEnabled=true;}
            };
            panel.Children.Add(post);
        }
        var related=catalog.Where(n=>n.id!=note.id && n.semester==note.semester && InBranch(n)).Take(3).ToList();
        if(related.Count>0)panel.Children.Add(HeadingText("Related notes",18));
        foreach(var other in related){
            var button=new Button{Content=Pair(other.title,other.subject),HorizontalContentAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,5,0,0)};
            button.Click+=delegate{Show(other);};
            panel.Children.Add(button);
        }
    }
    static async void LoadReaction(Func<Task> react){await react();}
}
