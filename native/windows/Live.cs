using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;

partial class Pilot {
    class Update {
        public string id {get;set;}
        public string type {get;set;}
        public bool? liked {get;set;}
        public int? bookmarkCount {get;set;}
        public Reply comment {get;set;}
        public string removed {get;set;}
        public int? likeCount {get;set;}
        public int? downloadCount {get;set;}
        public bool? saved {get;set;}
        public string version {get;set;}
        public long until {get;set;}
    }
    readonly Dictionary<string,bool> pendingMarks=new Dictionary<string,bool>();
    readonly Dictionary<string,string> markVersions=new Dictionary<string,string>();
    int markRevision;
    CancellationTokenSource subscription;
    bool liveEnabled, reconnecting;
    Func<Task> reloadDashboard;
    Action<Update> updateStats;

    void ApplyMark(string id,bool value){
        if(value)marks.Add(id);else marks.Remove(id);
        markRevision++;
        if(saved.IsChecked==true)Filter(false);else Details();
    }
    bool Current(Update change){
        if(change.version==null)return true;
        string next=change.version.TrimEnd('Z'), prior;
        if(markVersions.TryGetValue(change.id,out prior) && String.CompareOrdinal(prior,next)>0)return false;
        markVersions[change.id]=next;
        return true;
    }
    async Task SetBookmark(string id,bool value){
        var owner=session;
        bool confirmed=marks.Contains(id);
        ApplyMark(id,value);
        if(owner==null){Store("saved.json",marks);return;}
        bool active=pendingMarks.ContainsKey(id);
        pendingMarks[id]=value;
        if(active)return;
        try{
            do {
                value=pendingMarks[id];
                Label("Message").Text="Saving bookmark…";
                var result=await ApiAsync<Update>("POST","/api/notes/"+Uri.EscapeDataString(id)+"/save",new { saved=value },true);
                if(session!=owner)return;
                result.id=id;
                confirmed=result.saved.Value;
                if(Current(result) && pendingMarks[id]==value)ApplyMark(id,confirmed);
            }while(pendingMarks[id]!=value);
        }catch(Exception){
            if(session!=owner)return;
            ApplyMark(id,confirmed);
            Label("Message").Text="Could not confirm bookmark. Please try again.";
            throw;
        }finally{
            if(session==owner)pendingMarks.Remove(id);
        }
    }

    void UpdateRanking(string id,Update change){
        var item=catalog.FirstOrDefault(n=>n.id==id);
        if(item==null)return;
        int likes=change.likeCount??item.likeCount, downloads=change.downloadCount??item.downloadCount;
        if(item.likeCount==likes && item.downloadCount==downloads)return;
        item.likeCount=likes;
        item.downloadCount=downloads;
        Rank(catalog.Where(InBranch).ToList());
    }
    void StopLive(){
        if(subscription!=null)subscription.Cancel();
        subscription=null;
    }
    void StartLive(){
        StopLive();
        if(!liveEnabled || window.WindowState==WindowState.Minimized)return;
        subscription=new CancellationTokenSource();
        Listen(subscription.Token);
    }
    async void Listen(CancellationToken stop){
        int delay=1000;
        while(!stop.IsCancellationRequested){
            try{
                using(var ws=new ClientWebSocket())
                using(var lifetime=CancellationTokenSource.CreateLinkedTokenSource(stop)){
                    await ws.ConnectAsync(new Uri(API_BASE.Replace("https:", "wss:")+"/api/live"),stop);
                    string token=session==null?"":session.token;
                    var hello=Encoding.UTF8.GetBytes(json.Serialize(new {token=token,cards=true,note=watchedNote}));
                    await ws.SendAsync(new ArraySegment<byte>(hello),WebSocketMessageType.Text,true,stop);
                    var bytes=new byte[65536];
                    while(!stop.IsCancellationRequested){
                        var result=await ws.ReceiveAsync(new ArraySegment<byte>(bytes),lifetime.Token);
                        if(result.MessageType==WebSocketMessageType.Close){
                            if((int?)result.CloseStatus==4001 && session!=null && session.token==token)
                                await RefreshTokenAsync();
                            break;
                        }
                        if(!result.EndOfMessage || stop.IsCancellationRequested)break;
                        var change=json.Deserialize<Update>(Encoding.UTF8.GetString(bytes,0,result.Count));
                        if(change.type=="ready"){
                            delay=1000;
                            if(change.until>0)lifetime.CancelAfter((int)Math.Max(1000,change.until-(DateTime.UtcNow-new DateTime(1970,1,1)).TotalMilliseconds));
                            if(!reconnecting){reconnecting=true;continue;}
                        }
                        if(stop.IsCancellationRequested)return;
                        if(change.likeCount.HasValue || change.downloadCount.HasValue)UpdateRanking(change.id,change);
                        if(onDiscussion!=null && Selected!=null && change.id==Selected.id)onDiscussion(change);
                        if(change.likeCount.HasValue || change.downloadCount.HasValue){
                            if(reloadDashboard!=null && updateStats!=null)updateStats(change);
                            continue;
                        }
                        if(change.saved.HasValue){
                            if(pendingMarks.ContainsKey(change.id) || !Current(change))continue;
                            ApplyMark(change.id,change.saved.Value);
                        }else if(change.type!=null && Btn("Refresh").IsEnabled){
                            await Refresh();
                        }
                        if((change.saved.HasValue || change.type!=null) && !stop.IsCancellationRequested && reloadDashboard!=null)await reloadDashboard();
                    }
                }
            }catch(Exception){ /* The local catalog remains available. */ }
            try{await Task.Delay(delay,stop);}catch(OperationCanceledException){return;}
            delay=Math.Min(60000,delay*2);
        }
    }
}
