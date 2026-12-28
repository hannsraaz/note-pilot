using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using NotePilot;

public class UserInfo {
    public string uid {get;set;}
    public string email {get;set;}
    public string displayName {get;set;}
    public string photoURL {get;set;}
}
public class SessionData {
    public string token {get;set;}
    public string refreshToken {get;set;}
    public UserInfo user {get;set;}
}
public class NoteStats {
    public int total {get;set;}
    public int likes {get;set;}
    public int downloads {get;set;}
}
public class AccountBatch {
    public Note[] notes {get;set;}
    public bool hasMore {get;set;}
    public string nextCursor {get;set;}
    public NoteStats stats {get;set;}
}
public class ApiError {
    public string error {get;set;}
}

partial class Pilot {
    const string API_BASE="https://note-pilot-api.hannsraaz.workers.dev";
    static readonly string[] BranchNames=new[]{"IT","CSE","ECE","ME"};
    static readonly string[] CategoryNames=new[]{"Lecture Notes","Exam Prep","Lab Manual","Assignment Guide","Reference","Project Notes"};
    static readonly Regex DriveLinkRegex=new Regex(@"(?:/d/|id=)([A-Za-z0-9_-]{10,150})");

    SessionData session;
    Grid accountOverlay;
    StackPanel accountBody;
    string pendingView="dashboard";
    bool accountBusy;

    void LoadSession(){
        string path=Path.Combine(dir,"session.dat");
        if(!File.Exists(path))return;
        try{
            byte[] enc=File.ReadAllBytes(path);
            byte[] raw=ProtectedData.Unprotect(enc,null,DataProtectionScope.CurrentUser);
            session=json.Deserialize<SessionData>(Encoding.UTF8.GetString(raw));
        }catch(Exception){session=null;}
    }

    void SaveSession(SessionData data){
        session=data;
        string path=Path.Combine(dir,"session.dat");
        try{
            if(data==null){
                if(File.Exists(path))File.Delete(path);
                return;
            }
            byte[] raw=Encoding.UTF8.GetBytes(json.Serialize(data));
            byte[] enc=ProtectedData.Protect(raw,null,DataProtectionScope.CurrentUser);
            string temp=path+".tmp";
            File.WriteAllBytes(temp,enc);
            if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
        }catch(Exception){}
        UpdateAccountBadge();
    }

    void UpdateAccountBadge(){
        var btn=Btn("Account");
        if(btn==null)return;
        btn.ToolTip=session!=null && session.user!=null?("Account · "+(session.user.displayName??session.user.email)):"Sign in to NotePilot";
    }

    static string ExtractDriveId(string input){
        if(String.IsNullOrWhiteSpace(input))return null;
        string trimmed=input.Trim();
        var m=DriveLinkRegex.Match(trimmed);
        if(m.Success)return m.Groups[1].Value;
        if(Regex.IsMatch(trimmed,@"^[A-Za-z0-9_-]{10,150}$"))return trimmed;
        return null;
    }

    async Task<bool> RefreshTokenAsync(){
        if(session==null || String.IsNullOrEmpty(session.refreshToken))return false;
        try{
            var payload=json.Serialize(new{refreshToken=session.refreshToken});
            var content=new StringContent(payload,Encoding.UTF8,"application/json");
            var res=await http.PostAsync(API_BASE+"/api/auth/refresh",content);
            if(!res.IsSuccessStatusCode){
                if((int)res.StatusCode==400 || (int)res.StatusCode==401)SaveSession(null);
                return false;
            }
            var body=await res.Content.ReadAsStringAsync();
            var refreshed=json.Deserialize<Dictionary<string,object>>(body);
            if(refreshed!=null && refreshed.ContainsKey("token")){
                session.token=Convert.ToString(refreshed["token"]);
                if(refreshed.ContainsKey("refreshToken") && refreshed["refreshToken"]!=null)
                    session.refreshToken=Convert.ToString(refreshed["refreshToken"]);
                SaveSession(session);
                return true;
            }
        }catch(Exception){}
        return false;
    }

    async Task<T> ApiAsync<T>(string method,string endpoint,object body=null,bool requiresAuth=false){
        string url=API_BASE+(endpoint.StartsWith("/")?endpoint:"/"+endpoint);
        for(int attempt=0;attempt<2;attempt++){
            if(requiresAuth && (session==null || String.IsNullOrEmpty(session.token)))
                throw new InvalidOperationException("Please sign in first.");
            var req=new HttpRequestMessage(new HttpMethod(method),url);
            if(session!=null && !String.IsNullOrEmpty(session.token))
                req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",session.token);
            if(body!=null && method!="GET" && method!="HEAD")
                req.Content=new StringContent(json.Serialize(body),Encoding.UTF8,"application/json");
            var res=await http.SendAsync(req);
            if(res.StatusCode==System.Net.HttpStatusCode.Unauthorized && attempt==0 &&
                !endpoint.StartsWith("/api/auth/login") && !endpoint.StartsWith("/api/auth/register") &&
                session!=null && !String.IsNullOrEmpty(session.refreshToken)){
                if(await RefreshTokenAsync())continue;
            }
            string text=await res.Content.ReadAsStringAsync();
            if(!res.IsSuccessStatusCode){
                string message="Request failed (HTTP "+(int)res.StatusCode+").";
                try{
                    var err=json.Deserialize<ApiError>(text);
                    if(err!=null && !String.IsNullOrEmpty(err.error))message=err.error;
                }catch(Exception){}
                throw new InvalidOperationException(message);
            }
            return json.Deserialize<T>(text);
        }
        throw new InvalidOperationException("Session expired. Please sign in again.");
    }

    void EnsureAccountOverlay(){
        if(accountOverlay!=null)return;
        accountOverlay=new Grid{Visibility=Visibility.Collapsed,Background=new SolidColorBrush(Color.FromArgb(118,18,31,54))};
        var shell=new Glass{
            Style=(Style)window.Resources[typeof(Glass)],
            MaxWidth=780,
            MaxHeight=720,
            Margin=new Thickness(24),
            Padding=new Thickness(24),
            VerticalAlignment=VerticalAlignment.Center,
            HorizontalAlignment=HorizontalAlignment.Center
        };
        shell.SetResourceReference(Border.BackgroundProperty,"Solid");
        var scroll=new ScrollViewer{VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        accountBody=new StackPanel{MinWidth=400};
        scroll.Content=accountBody;
        shell.Child=scroll;
        accountOverlay.Children.Add(shell);
        stage.Children.Add(accountOverlay);
    }

    void OpenAccount(string view){
        EnsureAccountOverlay();
        Close();
        pendingView=view;
        accountOverlay.Visibility=Visibility.Visible;
        UI<Glass>("Toolbar").IsEnabled=false;
        page.IsEnabled=false;
        if(session==null || String.IsNullOrEmpty(session.token))RenderAuth(false);
        else if(view=="upload")RenderUpload();
        else RenderDashboard();
    }

    void CloseAccount(){
        if(accountOverlay==null || accountOverlay.Visibility!=Visibility.Visible)return;
        accountOverlay.Visibility=Visibility.Collapsed;
        UI<Glass>("Toolbar").IsEnabled=true;
        page.IsEnabled=true;
    }

    TextBlock HeadingText(string text,double size=24){
        var t=new TextBlock{Text=text,FontSize=size,FontWeight=FontWeights.Bold,TextWrapping=TextWrapping.Wrap};
        t.SetResourceReference(TextBlock.ForegroundProperty,"Accent");
        return t;
    }

    TextBlock MutedText(string text,double size=13){
        var t=new TextBlock{Text=text,FontSize=size,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,4,0,0)};
        t.SetResourceReference(TextBlock.ForegroundProperty,"Muted");
        return t;
    }

    TextBlock FieldLabel(string text){
        var t=new TextBlock{Text=text,FontSize=13,FontWeight=FontWeights.SemiBold,Margin=new Thickness(0,12,0,4)};
        t.SetResourceReference(TextBlock.ForegroundProperty,"Ink");
        return t;
    }

    Glass InputBox(TextBox box){
        box.Foreground=Brushes.Transparent;
        box.SetResourceReference(TextBox.ForegroundProperty,"Ink");
        box.SetResourceReference(TextBox.CaretBrushProperty,"Ink");
        box.BorderThickness=new Thickness(0);
        box.Background=Brushes.Transparent;
        box.VerticalContentAlignment=VerticalAlignment.Center;
        box.Padding=new Thickness(4,8,4,8);
        var wrap=new Glass{Style=(Style)window.Resources[typeof(Glass)],CornerRadius=new CornerRadius(14),Padding=new Thickness(10,0,10,0),MinHeight=42};
        wrap.SetResourceReference(Border.BackgroundProperty,"Inset");
        wrap.Child=box;
        return wrap;
    }

    Glass PasswordInputBox(PasswordBox box){
        box.SetResourceReference(PasswordBox.ForegroundProperty,"Ink");
        box.SetResourceReference(PasswordBox.CaretBrushProperty,"Ink");
        box.BorderThickness=new Thickness(0);
        box.Background=Brushes.Transparent;
        box.VerticalContentAlignment=VerticalAlignment.Center;
        box.Padding=new Thickness(4,8,4,8);
        var wrap=new Glass{Style=(Style)window.Resources[typeof(Glass)],CornerRadius=new CornerRadius(14),Padding=new Thickness(10,0,10,0),MinHeight=42};
        wrap.SetResourceReference(Border.BackgroundProperty,"Inset");
        wrap.Child=box;
        return wrap;
    }

    Border NoticeBox(string title,string text){
        var stack=new StackPanel();
        var head=new TextBlock{Text=title,FontSize=13,FontWeight=FontWeights.SemiBold};
        head.SetResourceReference(TextBlock.ForegroundProperty,"Accent");
        var body=new TextBlock{Text=text,FontSize=12.5,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,4,0,0)};
        body.SetResourceReference(TextBlock.ForegroundProperty,"Muted");
        stack.Children.Add(head);stack.Children.Add(body);
        var border=new Border{
            CornerRadius=new CornerRadius(14),
            Padding=new Thickness(12,10,12,10),
            Margin=new Thickness(0,12,0,0),
            Background=new SolidColorBrush(Color.FromArgb(42,91,117,158)),
            BorderBrush=new SolidColorBrush(Color.FromArgb(80,91,117,158)),
            BorderThickness=new Thickness(1),
            Child=stack
        };
        return border;
    }

    DockPanel ModalHeader(string title,string subtitle,UIElement rightExtra=null){
        var bar=new DockPanel{Margin=new Thickness(0,0,0,12)};
        var close=new Button{Content="✕",Style=(Style)window.Resources["Link"],VerticalAlignment=VerticalAlignment.Top};
        close.Click+=delegate{CloseAccount();};
        DockPanel.SetDock(close,Dock.Right);
        bar.Children.Add(close);
        if(rightExtra!=null){
            DockPanel.SetDock(rightExtra,Dock.Right);
            bar.Children.Add(rightExtra);
        }
        var titles=new StackPanel();
        titles.Children.Add(HeadingText(title,24));
        if(!String.IsNullOrEmpty(subtitle))titles.Children.Add(MutedText(subtitle,14));
        bar.Children.Add(titles);
        return bar;
    }

    void RenderAuth(bool isSignup){
        accountBody.Children.Clear();
        accountBody.MaxWidth=440;
        accountBody.Children.Add(ModalHeader(
            isSignup?"Create your account":"Sign in to NotePilot",
            isSignup?"Bookmark notes across devices and publish your PDFs.":"Access your dashboard, bookmarks, and uploads."
        ));

        var tabs=new UniformGrid{Columns=2,Margin=new Thickness(0,0,0,10)};
        var signInTab=new Button{Content="Sign in",Margin=new Thickness(0,0,6,0)};
        var signUpTab=new Button{Content="Create account",Margin=new Thickness(6,0,0,0)};
        if(!isSignup)signInTab.Style=(Style)window.Resources["Primary"];
        else signUpTab.Style=(Style)window.Resources["Primary"];
        signInTab.Click+=delegate{RenderAuth(false);};
        signUpTab.Click+=delegate{RenderAuth(true);};
        tabs.Children.Add(signInTab);tabs.Children.Add(signUpTab);
        accountBody.Children.Add(tabs);

        TextBox nameBox=null;
        if(isSignup){
            nameBox=new TextBox();
            accountBody.Children.Add(FieldLabel("Full name"));
            accountBody.Children.Add(InputBox(nameBox));
        }

        var emailBox=new TextBox();
        accountBody.Children.Add(FieldLabel("Email"));
        accountBody.Children.Add(InputBox(emailBox));

        var passBox=new PasswordBox();
        accountBody.Children.Add(FieldLabel("Password"));
        accountBody.Children.Add(PasswordInputBox(passBox));

        PasswordBox confirmBox=null;
        if(isSignup){
            confirmBox=new PasswordBox();
            accountBody.Children.Add(FieldLabel("Confirm password"));
            accountBody.Children.Add(PasswordInputBox(confirmBox));
        }

        var statusText=MutedText("",13);
        statusText.Margin=new Thickness(0,10,0,0);

        var submit=new Button{
            Content=isSignup?"Create account":"Sign in",
            Style=(Style)window.Resources["Primary"],
            Margin=new Thickness(0,14,0,0)
        };
        submit.Click+=async delegate{
            if(accountBusy)return;
            string email=emailBox.Text.Trim();
            string password=passBox.Password;
            string name=nameBox!=null?nameBox.Text.Trim():"";
            if(String.IsNullOrEmpty(email)||String.IsNullOrEmpty(password)){
                statusText.Text="Enter your email and password.";return;
            }
            if(isSignup && password.Length<6){
                statusText.Text="Password must be at least 6 characters long.";return;
            }
            if(isSignup && password!=confirmBox.Password){
                statusText.Text="Passwords do not match.";return;
            }
            accountBusy=true;submit.IsEnabled=false;
            statusText.Text=isSignup?"Creating your account…":"Signing in…";
            try{
                SessionData result;
                if(isSignup)result=await ApiAsync<SessionData>("POST","/api/auth/register",new{name,email,password});
                else result=await ApiAsync<SessionData>("POST","/api/auth/login",new{email,password});
                SaveSession(result);
                if(pendingView=="upload")RenderUpload();else RenderDashboard();
            }catch(Exception e){
                statusText.Text=e.Message;
            }finally{accountBusy=false;submit.IsEnabled=true;}
        };
        accountBody.Children.Add(submit);
        accountBody.Children.Add(statusText);
        accountBody.Children.Add(NoticeBox(
            "Google Sign-In unavailable without a browser",
            "Google prohibits embedded WebView OAuth (disallowed_useragent) and desktop OAuth requires opening the system browser. Use email and password here to stay fully inside the app."
        ));
    }

    Border StatCard(string label,TextBlock valueText){
        var stack=new StackPanel();
        valueText.FontSize=24;valueText.FontWeight=FontWeights.Bold;
        valueText.SetResourceReference(TextBlock.ForegroundProperty,"Accent");
        var lbl=new TextBlock{Text=label,FontSize=12.5,Margin=new Thickness(0,2,0,0)};
        lbl.SetResourceReference(TextBlock.ForegroundProperty,"Muted");
        stack.Children.Add(valueText);stack.Children.Add(lbl);
        var card=new Glass{Style=(Style)window.Resources[typeof(Glass)],CornerRadius=new CornerRadius(16),Padding=new Thickness(14,10,14,10),Margin=new Thickness(4)};
        card.SetResourceReference(Border.BackgroundProperty,"Pane");
        card.Child=stack;
        return card;
    }

    async void RenderDashboard(){
        accountBody.Children.Clear();
        accountBody.MaxWidth=720;
        var user=session!=null?session.user:null;
        if(user==null){RenderAuth(false);return;}

        var headerBtns=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Top};
        var uploadBtn=new Button{Content="Upload notes",Style=(Style)window.Resources["Primary"],Margin=new Thickness(0,0,6,0),Padding=new Thickness(12,6,12,6)};
        uploadBtn.Click+=delegate{RenderUpload();};
        var refreshBtn=new Button{Content="Refresh",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        refreshBtn.Click+=delegate{RenderDashboard();};
        var signOutBtn=new Button{Content="Sign out",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        signOutBtn.Click+=delegate{SaveSession(null);RenderAuth(false);};
        headerBtns.Children.Add(uploadBtn);headerBtns.Children.Add(refreshBtn);headerBtns.Children.Add(signOutBtn);

        accountBody.Children.Add(ModalHeader(
            String.IsNullOrWhiteSpace(user.displayName)?"Student Dashboard":user.displayName,
            user.email??"",
            headerBtns
        ));

        var stUploads=new TextBlock{Text="…"};
        var stLikes=new TextBlock{Text="…"};
        var stDownloads=new TextBlock{Text="…"};
        var stSaved=new TextBlock{Text="…"};
        var statsGrid=new UniformGrid{Columns=4,Margin=new Thickness(-4,4,-4,12)};
        statsGrid.Children.Add(StatCard("Uploads",stUploads));
        statsGrid.Children.Add(StatCard("Likes",stLikes));
        statsGrid.Children.Add(StatCard("Downloads",stDownloads));
        statsGrid.Children.Add(StatCard("Saved",stSaved));
        accountBody.Children.Add(statsGrid);

        var status=MutedText("Loading your dashboard…",13);
        accountBody.Children.Add(status);

        accountBody.Children.Add(new TextBlock{Text="My uploads",FontSize=18,FontWeight=FontWeights.Bold,Margin=new Thickness(0,14,0,8)});
        var uploadsPanel=new StackPanel();
        accountBody.Children.Add(uploadsPanel);

        accountBody.Children.Add(new TextBlock{Text="Saved notes",FontSize=18,FontWeight=FontWeights.Bold,Margin=new Thickness(0,18,0,8)});
        var savedPanel=new StackPanel();
        accountBody.Children.Add(savedPanel);

        try{
            var uploadsTask=ApiAsync<AccountBatch>("GET","/api/users/"+Uri.EscapeDataString(user.uid)+"/uploads?paginated=true&summary=true&limit=50");
            var savedTask=ApiAsync<AccountBatch>("GET","/api/users/"+Uri.EscapeDataString(user.uid)+"/saved?paginated=true&summary=true&limit=50",null,true);
            await Task.WhenAll(uploadsTask,savedTask);

            var uploads=uploadsTask.Result;
            var savedRes=savedTask.Result;
            if(uploads.stats!=null){
                stUploads.Text=uploads.stats.total.ToString();
                stLikes.Text=uploads.stats.likes.ToString();
                stDownloads.Text=uploads.stats.downloads.ToString();
            }else{
                stUploads.Text=(uploads.notes!=null?uploads.notes.Length:0).ToString();
                stLikes.Text="0";stDownloads.Text="0";
            }
            stSaved.Text=(savedRes.stats!=null?savedRes.stats.total:(savedRes.notes!=null?savedRes.notes.Length:0)).ToString();
            status.Text="";

            uploadsPanel.Children.Clear();
            if(uploads.notes==null||uploads.notes.Length==0){
                uploadsPanel.Children.Add(MutedText("No uploads yet. Select Upload notes to share a PDF link.",13));
            }else{
                foreach(var n in uploads.notes){
                    var note=n;
                    var row=new Glass{Style=(Style)window.Resources[typeof(Glass)],CornerRadius=new CornerRadius(14),Padding=new Thickness(12,10,12,10),Margin=new Thickness(0,0,0,8)};
                    row.SetResourceReference(Border.BackgroundProperty,"Pane");
                    var dock=new DockPanel();
                    var actions=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
                    var openBtn=new Button{Content="Open",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    openBtn.Click+=async delegate{Selected=note;await Open(false);};
                    var editBtn=new Button{Content="Edit",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    editBtn.Click+=delegate{RenderEditNote(note);};
                    var delBtn=new Button{Content="Delete",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    delBtn.Click+=async delegate{
                        var confirm=MessageBox.Show(window,
                            "Delete \""+note.title+"\" from NotePilot?\n\nNote: deleting the PDF file inside Google Drive requires Google Drive OAuth, so remove the file in Drive manually if needed.",
                            "Delete note",MessageBoxButton.YesNo,MessageBoxImage.Warning);
                        if(confirm!=MessageBoxResult.Yes)return;
                        try{
                            status.Text="Deleting note…";
                            await ApiAsync<Dictionary<string,object>>("DELETE","/api/notes/"+Uri.EscapeDataString(note.id),null,true);
                            await Refresh();
                            RenderDashboard();
                        }catch(Exception ex){status.Text=ex.Message;}
                    };
                    actions.Children.Add(openBtn);actions.Children.Add(editBtn);actions.Children.Add(delBtn);
                    DockPanel.SetDock(actions,Dock.Right);
                    dock.Children.Add(actions);
                    dock.Children.Add(Pair(note.title??"Untitled",note.Summary));
                    row.Child=dock;
                    uploadsPanel.Children.Add(row);
                }
            }

            savedPanel.Children.Clear();
            if(savedRes.notes==null||savedRes.notes.Length==0){
                savedPanel.Children.Add(MutedText("No saved notes yet.",13));
            }else{
                foreach(var n in savedRes.notes){
                    var note=n;
                    var row=new Glass{Style=(Style)window.Resources[typeof(Glass)],CornerRadius=new CornerRadius(14),Padding=new Thickness(12,10,12,10),Margin=new Thickness(0,0,0,8)};
                    row.SetResourceReference(Border.BackgroundProperty,"Pane");
                    var dock=new DockPanel();
                    var actions=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
                    var openBtn=new Button{Content="Open",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    openBtn.Click+=async delegate{Selected=note;await Open(false);};
                    var unsaveBtn=new Button{Content="Unsave",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    unsaveBtn.Click+=async delegate{
                        try{
                            status.Text="Updating saved notes…";
                            await ApiAsync<Dictionary<string,object>>("POST","/api/notes/"+Uri.EscapeDataString(note.id)+"/save",new{},true);
                            RenderDashboard();
                        }catch(Exception ex){status.Text=ex.Message;}
                    };
                    actions.Children.Add(openBtn);actions.Children.Add(unsaveBtn);
                    DockPanel.SetDock(actions,Dock.Right);
                    dock.Children.Add(actions);
                    dock.Children.Add(Pair(note.title??"Untitled",note.Summary));
                    row.Child=dock;
                    savedPanel.Children.Add(row);
                }
            }
        }catch(Exception e){
            status.Text=e.Message;
        }
    }

    WrapPanel BranchCheckboxes(IEnumerable<string> selected){
        var set=new HashSet<string>(selected??new string[0],StringComparer.OrdinalIgnoreCase);
        var wrap=new WrapPanel{Margin=new Thickness(0,4,0,0)};
        foreach(var b in BranchNames){
            wrap.Children.Add(new CheckBox{
                Content=b,
                IsChecked=set.Contains(b),
                Margin=new Thickness(0,0,16,6),
                Foreground=(Brush)window.Resources["Ink"]
            });
        }
        return wrap;
    }

    string[] ReadSelectedBranches(WrapPanel wrap){
        return wrap.Children.OfType<CheckBox>().Where(c=>c.IsChecked==true).Select(c=>c.Content.ToString()).ToArray();
    }

    void RenderNoteForm(Note existing){
        bool isEdit=existing!=null;
        accountBody.Children.Clear();
        accountBody.MaxWidth=580;

        var backBtn=new Button{Content="← Dashboard",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        backBtn.Click+=delegate{RenderDashboard();};

        accountBody.Children.Add(ModalHeader(
            isEdit?"Edit note":"Upload notes",
            isEdit?"Update metadata for your published PDF.":"Publish a public Google Drive PDF link to the NotePilot library.",
            backBtn
        ));

        var titleBox=new TextBox{Text=isEdit?(existing.title??""):""};
        accountBody.Children.Add(FieldLabel("Title *"));
        accountBody.Children.Add(InputBox(titleBox));

        var subjectBox=new TextBox{Text=isEdit?(existing.subject??""):""};
        accountBody.Children.Add(FieldLabel("Subject *"));
        accountBody.Children.Add(InputBox(subjectBox));

        var row=new UniformGrid{Columns=2,Margin=new Thickness(-6,0,-6,0)};
        var semWrap=new StackPanel{Margin=new Thickness(6,0,6,0)};
        semWrap.Children.Add(FieldLabel("Semester"));
        var semBox=new ComboBox{ItemsSource=Enumerable.Range(1,8).Select(i=>"Semester "+i).ToArray()};
        semBox.SelectedItem=isEdit&&!String.IsNullOrEmpty(existing.semester)?existing.semester:"Semester 1";
        if(semBox.SelectedIndex<0)semBox.SelectedIndex=0;
        semWrap.Children.Add(semBox);

        var catWrap=new StackPanel{Margin=new Thickness(6,0,6,0)};
        catWrap.Children.Add(FieldLabel("Category"));
        var catBox=new ComboBox{ItemsSource=CategoryNames};
        catBox.SelectedItem=isEdit&&!String.IsNullOrEmpty(existing.category)?existing.category:CategoryNames[0];
        if(catBox.SelectedIndex<0)catBox.SelectedIndex=0;
        catWrap.Children.Add(catBox);

        row.Children.Add(semWrap);row.Children.Add(catWrap);
        accountBody.Children.Add(row);

        accountBody.Children.Add(FieldLabel("Branches *"));
        var branchWrap=BranchCheckboxes(isEdit?existing.branches:new[]{"IT"});
        accountBody.Children.Add(branchWrap);

        var descBox=new TextBox{
            Text=isEdit?(existing.description??""):"",
            AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MinHeight=70
        };
        accountBody.Children.Add(FieldLabel("Description"));
        accountBody.Children.Add(InputBox(descBox));

        var tagsBox=new TextBox();
        accountBody.Children.Add(FieldLabel("Tags (comma separated)"));
        accountBody.Children.Add(InputBox(tagsBox));

        TextBox linkBox=null;
        if(!isEdit){
            linkBox=new TextBox();
            accountBody.Children.Add(FieldLabel("Public Google Drive PDF link *"));
            accountBody.Children.Add(InputBox(linkBox));
            accountBody.Children.Add(NoticeBox(
                "Direct local PDF upload requires Google Drive OAuth",
                "NotePilot stores PDFs in each uploader's Google Drive, and Google Drive OAuth requires a browser consent popup. To upload natively without opening a browser, upload your PDF to Google Drive with \"Anyone with the link\" enabled and paste the link above."
            ));
        }

        var status=MutedText("",13);
        status.Margin=new Thickness(0,10,0,0);

        var submit=new Button{
            Content=isEdit?"Save changes":"Publish note",
            Style=(Style)window.Resources["Primary"],
            Margin=new Thickness(0,14,0,0)
        };
        submit.Click+=async delegate{
            if(accountBusy)return;
            string title=titleBox.Text.Trim();
            string subjectText=subjectBox.Text.Trim();
            var branches=ReadSelectedBranches(branchWrap);
            if(String.IsNullOrEmpty(title)){status.Text="Enter a title for the note.";return;}
            if(String.IsNullOrEmpty(subjectText)){status.Text="Enter a subject name.";return;}
            if(branches.Length==0){status.Text="Select at least one branch.";return;}
            var tags=tagsBox.Text.Split(new[]{','},StringSplitOptions.RemoveEmptyEntries).Select(t=>t.Trim()).Where(t=>t.Length>0).ToArray();

            string driveId=null;
            if(!isEdit){
                driveId=ExtractDriveId(linkBox.Text);
                if(String.IsNullOrEmpty(driveId)){
                    status.Text="Enter a valid public Google Drive PDF link (or file ID).";return;
                }
            }

            accountBusy=true;submit.IsEnabled=false;
            status.Text=isEdit?"Saving changes…":"Publishing note…";
            try{
                if(isEdit){
                    await ApiAsync<Dictionary<string,object>>("PUT","/api/notes/"+Uri.EscapeDataString(existing.id),new{
                        title,
                        subject=subjectText,
                        branches,
                        semester=(string)semBox.SelectedItem,
                        category=(string)catBox.SelectedItem,
                        description=descBox.Text.Trim(),
                        tags
                    },true);
                }else{
                    var payload=new{
                        note=new{
                            title,
                            subject=subjectText,
                            branches,
                            semester=(string)semBox.SelectedItem,
                            category=(string)catBox.SelectedItem,
                            description=descBox.Text.Trim(),
                            tags
                        },
                        uploadMeta=new{
                            storageProvider="google-drive",
                            storagePath=driveId,
                            fileName=title+".pdf",
                            fileSize=0,
                            fileUrl="https://drive.google.com/file/d/"+driveId+"/view?usp=drivesdk",
                            downloadUrl="https://drive.google.com/uc?export=download&id="+driveId,
                            previewUrl="https://drive.google.com/file/d/"+driveId+"/preview"
                        }
                    };
                    await ApiAsync<Dictionary<string,object>>("POST","/api/notes",payload,true);
                }
                await Refresh();
                RenderDashboard();
            }catch(Exception ex){
                status.Text=ex.Message;
            }finally{accountBusy=false;submit.IsEnabled=true;}
        };
        accountBody.Children.Add(submit);
        accountBody.Children.Add(status);
    }

    void RenderUpload(){RenderNoteForm(null);}
    void RenderEditNote(Note note){RenderNoteForm(note);}
}
