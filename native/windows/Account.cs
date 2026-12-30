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
        var previous=session;
        session=data;
        if(previous!=session){
            markRevision++;
            pendingMarks.Clear();
            markVersions.Clear();
            marks.Clear();
            StartLive();
        }
        if(data==null)marks=new HashSet<string>(Load("saved.json",new string[0]));
        UpdateAccountBadge();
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
        if(Regex.IsMatch(trimmed,@"^[A-Za-z0-9_-]{10,150}$"))return trimmed;
        Uri url;
        if(!Uri.TryCreate(trimmed,UriKind.Absolute,out url) || url.Scheme!="https" ||
            url.Host!="drive.google.com" || url.UserInfo!="" || !url.IsDefaultPort)return null;
        var m=Regex.Match(url.AbsolutePath,@"^/file/(?:u/\d+/)?d/([A-Za-z0-9_-]{10,150})(?:/(?:view|preview|edit))?/?$");
        if(m.Success)return m.Groups[1].Value;
        if(url.AbsolutePath=="/open" || url.AbsolutePath=="/uc"){
            m=Regex.Match(url.Query,@"[?&]id=([A-Za-z0-9_-]{10,150})(?:&|$)");
            if(m.Success)return m.Groups[1].Value;
        }
        return null;
    }

    Task<bool> refreshing;
    SessionData refreshingOwner;
    Task<bool> RefreshTokenAsync(){
        if(refreshing==null || refreshing.IsCompleted || refreshingOwner!=session){
            refreshingOwner=session;
            refreshing=RefreshCurrentToken();
        }
        return refreshing;
    }
    async Task<bool> RefreshCurrentToken(){
        if(session==null || String.IsNullOrEmpty(session.refreshToken))return false;
        try{
            var owner=session;
            var payload=json.Serialize(new{refreshToken=session.refreshToken});
            var content=new StringContent(payload,Encoding.UTF8,"application/json");
            var res=await http.PostAsync(API_BASE+"/api/auth/refresh",content);
            if(session!=owner)return false;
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
        var requestOwner=session;
        string url=API_BASE+(endpoint.StartsWith("/")?endpoint:"/"+endpoint);
        for(int attempt=0;attempt<2;attempt++){
            if(requiresAuth && (session!=requestOwner || session==null || String.IsNullOrEmpty(session.token)))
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

    async Task<Dictionary<string,object>> UploadPdfAsync(string filePath,object note){
        var info=new FileInfo(filePath);
        if(!info.Exists)throw new InvalidOperationException("Selected PDF file was not found.");
        if(info.Length==0)throw new InvalidOperationException("Selected PDF file is empty.");
        if(info.Length>25L*1024L*1024L)throw new InvalidOperationException("PDF file exceeds the 25 MB limit.");
        byte[] bytes=await Task.Run(()=>File.ReadAllBytes(filePath));
        if(bytes.Length<5 || bytes[0]!=0x25 || bytes[1]!=0x50 || bytes[2]!=0x44 || bytes[3]!=0x46 || bytes[4]!=0x2D)
            throw new InvalidOperationException("Selected file is not a valid PDF.");
        string fileName=Path.GetFileName(filePath);
        for(int attempt=0;attempt<2;attempt++){
            if(session==null || String.IsNullOrEmpty(session.token))
                throw new InvalidOperationException("Please sign in first.");
            var req=new HttpRequestMessage(HttpMethod.Post,API_BASE+"/api/files");
            req.Headers.Authorization=new AuthenticationHeaderValue("Bearer",session.token);
            req.Headers.Add("X-File-Name",Uri.EscapeDataString(fileName));
            var header=Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(note)));
            if(header.Length>16384)throw new InvalidOperationException("Shorten the note description or tags.");
            req.Headers.Add("X-Note",header);
            var content=new ByteArrayContent(bytes);
            content.Headers.ContentType=new MediaTypeHeaderValue("application/pdf");
            req.Content=content;
            var res=await http.SendAsync(req);
            if(res.StatusCode==System.Net.HttpStatusCode.Unauthorized && attempt==0 &&
                session!=null && !String.IsNullOrEmpty(session.refreshToken)){
                if(await RefreshTokenAsync())continue;
            }
            string text=await res.Content.ReadAsStringAsync();
            if(!res.IsSuccessStatusCode){
                string message="PDF upload failed (HTTP "+(int)res.StatusCode+").";
                try{
                    var err=json.Deserialize<ApiError>(text);
                    if(err!=null && !String.IsNullOrEmpty(err.error))message=err.error;
                }catch(Exception){}
                throw new InvalidOperationException(message);
            }
            return json.Deserialize<Dictionary<string,object>>(text);
        }
        throw new InvalidOperationException("Session expired. Please sign in again.");
    }

    void EnsureAccountOverlay(){
        if(accountOverlay!=null)return;
        accountOverlay=new Grid{Visibility=Visibility.Collapsed};
        var shell=new Glass{
            Style=(Style)window.Resources[typeof(Glass)],
            MaxWidth=1020,
            CornerRadius=new CornerRadius(26),
            Margin=new Thickness(24),
            Padding=new Thickness(24),
            VerticalAlignment=VerticalAlignment.Center,
            HorizontalAlignment=HorizontalAlignment.Center
        };
        shell.SetResourceReference(Border.BackgroundProperty,"Reading");
        var scroll=new ScrollViewer{VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        scroll.ScrollChanged+=delegate{Glass.Redraw(scroll);};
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
        page.Visibility=toolbar.Visibility=Visibility.Collapsed;
        accountOverlay.Visibility=Visibility.Visible;
        UI<Glass>("Toolbar").IsEnabled=false;
        page.IsEnabled=false;
        if(session==null || String.IsNullOrEmpty(session.token))RenderAuth(false);
        else if(view=="upload")RenderUpload();
        else RenderDashboard();
    }

    void CloseAccount(){
        if(accountBody!=null && !accountBody.IsEnabled)return;
        CancelApproval();
        if(accountOverlay==null || accountOverlay.Visibility!=Visibility.Visible)return;
        accountOverlay.Visibility=Visibility.Collapsed;
        page.Visibility=toolbar.Visibility=Visibility.Visible;
        reloadDashboard=null;
        accountBody.Children.Clear();
        UI<Glass>("Toolbar").IsEnabled=true;
        page.IsEnabled=true;
    }

    TextBlock HeadingText(string text,double size=24){
        var t=new TextBlock{Text=text,FontSize=size,FontWeight=FontWeights.Bold,TextWrapping=TextWrapping.Wrap};
        t.SetResourceReference(TextBlock.ForegroundProperty,"Ink");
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
        head.SetResourceReference(TextBlock.ForegroundProperty,"Ink");
        var body=new TextBlock{Text=text,FontSize=12.5,TextWrapping=TextWrapping.Wrap,Margin=new Thickness(0,4,0,0)};
        body.SetResourceReference(TextBlock.ForegroundProperty,"Muted");
        stack.Children.Add(head);stack.Children.Add(body);
        var border=new Border{
            CornerRadius=new CornerRadius(14),
            Padding=new Thickness(12,10,12,10),
            Margin=new Thickness(0,12,0,0),
            Background=(Brush)window.Resources["Inset"],
            BorderBrush=(Brush)window.Resources["Line"],
            BorderThickness=new Thickness(1),
            Child=stack
        };
        return border;
    }

    DockPanel ModalHeader(string title,string subtitle,UIElement rightExtra=null){
        var bar=new DockPanel{Margin=new Thickness(0,0,0,12)};
        var home=new Button{Content="‹  Back to home",HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,0,0,18)};
        home.Click+=delegate{
            CloseAccount();
            if(!accountOverlay.IsVisible)Go("Home");
        };
        accountBody.Children.Add(home);
        if(rightExtra!=null){
            DockPanel.SetDock(rightExtra,Dock.Right);
            bar.Children.Add(rightExtra);
        }
        var titles=new StackPanel{Margin=new Thickness(0,0,18,0)};
        titles.Children.Add(HeadingText(title,24));
        if(!String.IsNullOrEmpty(subtitle))titles.Children.Add(MutedText(subtitle,14));
        bar.Children.Add(titles);
        return bar;
    }

    void RenderAuth(bool isSignup){
        CancelApproval();
        ((ScrollViewer)((Glass)accountOverlay.Children[0]).Child).ScrollToTop();
        reloadDashboard=null;
        accountBody.Children.Clear();
        accountBody.MinWidth=400;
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
        accountBody.Children.Add(GoogleButton());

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
                await AcceptLogin(result);
            }catch(Exception e){
                statusText.Text=e.Message.Contains("EMAIL_EXISTS")?"This email already has an account. Sign in instead.":
                    e.Message.Contains("INVALID_")||e.Message.Contains("EMAIL_NOT_FOUND")?"Check your email and password.":
                    "Could not sign in. Check your connection and try again.";
            }finally{accountBusy=false;submit.IsEnabled=true;}
        };
        accountBody.Children.Add(submit);
        accountBody.Children.Add(statusText);

    }

    Border StatCard(string label,TextBlock valueText){
        var stack=new StackPanel();
        var marker=new Border{Width=24,Height=3,HorizontalAlignment=HorizontalAlignment.Left,Margin=new Thickness(0,0,0,4)};
        marker.SetResourceReference(Border.BackgroundProperty,label=="Saved"?"Highlight":label=="Likes"?"Alert":label=="Downloads"?"Success":"Accent");
        stack.Children.Add(marker);
        valueText.FontSize=24;valueText.FontWeight=FontWeights.Bold;
        valueText.SetResourceReference(TextBlock.ForegroundProperty,"Ink");
        var lbl=new TextBlock{Text=label,FontSize=12.5,Margin=new Thickness(0,2,0,0)};
        lbl.SetResourceReference(TextBlock.ForegroundProperty,"Muted");
        stack.Children.Add(valueText);stack.Children.Add(lbl);
        var card=new Border{CornerRadius=new CornerRadius(16),Padding=new Thickness(14,10,14,10),Margin=new Thickness(4)};
        card.SetResourceReference(Border.BackgroundProperty,"Reading");
        card.Child=stack;
        return card;
    }

    async Task<AccountBatch> AccountPages(string path){
        var first=await ApiAsync<AccountBatch>("GET",path,null,true);
        var notes=new List<Note>(first.notes??new Note[0]);
        var page=first;
        while(page.hasMore&&!String.IsNullOrEmpty(page.nextCursor)){
            page=await ApiAsync<AccountBatch>("GET",path+"&cursor="+Uri.EscapeDataString(page.nextCursor),null,true);
            notes.AddRange(page.notes??new Note[0]);
        }
        first.notes=notes.ToArray();
        return first;
    }

    async Task SyncMarks(UserInfo user){
        if(pendingMarks.Count!=0)return;
        int revision=markRevision;
        try{
            var result=await AccountPages("/api/users/"+Uri.EscapeDataString(user.uid)+"/saved?paginated=true&limit=50&idsOnly=true");
            if(session==null||session.user!=user||revision!=markRevision)return;
            marks=new HashSet<string>(result.notes.Select(n=>n.id));Filter(false);
        }catch(Exception){ /* Keep the current selection when offline. */ }
    }

    async void RenderDashboard(){
        ((ScrollViewer)((Glass)accountOverlay.Children[0]).Child).ScrollToTop();
        reloadDashboard=null;
        accountBody.Children.Clear();
        accountBody.MaxWidth=720;
        accountBody.MinWidth=630;
        var user=session!=null?session.user:null;
        if(user==null){RenderAuth(false);return;}

        var headerBtns=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Top};
        var uploadBtn=new Button{Content="Upload notes",Style=(Style)window.Resources["Primary"],Margin=new Thickness(0,0,6,0),Padding=new Thickness(12,6,12,6)};
        uploadBtn.Click+=delegate{RenderUpload();};
        var refreshBtn=new Button{Content="Refresh",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        refreshBtn.Click+=delegate{RenderDashboard();};
        var signOutBtn=new Button{Content="Sign out",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        signOutBtn.Click+=delegate{SaveSession(null);Filter(false);RenderAuth(false);};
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

        int generation=0;
        reloadDashboard=async delegate{
        int request=++generation, revision=markRevision;
        try{
            var path="/api/users/"+Uri.EscapeDataString(user.uid);
            var savedTask=AccountPages(path+"/saved?paginated=true&summary=true&limit=50");
            var uploadsTask=AccountPages(path+"/uploads?paginated=true&summary=true&limit=50");
            await Task.WhenAll(savedTask,uploadsTask);
            if(session==null || session.user!=user || request!=generation || !accountBody.Children.Contains(savedPanel))return;
            var savedRes=savedTask.Result;
            var uploads=uploadsTask.Result;
            if(revision==markRevision && pendingMarks.Count==0){
                marks=new HashSet<string>(savedRes.notes.Select(n=>n.id));Filter(false);
            }
            var counters=uploads.notes.ToDictionary(n=>n.id);
            var versions=new Dictionary<string,string>();
            updateStats=delegate(Update change){
                Note n;
                if(!counters.TryGetValue(change.id,out n))return;
                string key=change.id+(change.likeCount.HasValue?"/likes":"/downloads"),prior;
                if(!versions.TryGetValue(key,out prior))prior=n._updateTime??"";
                if(String.CompareOrdinal(change.version.TrimEnd('Z'),prior.TrimEnd('Z'))<0)return;
                versions[key]=change.version;
                if(change.likeCount.HasValue){
                    stLikes.Text=Math.Max(0,int.Parse(stLikes.Text)+change.likeCount.Value-n.likeCount).ToString();
                    n.likeCount=change.likeCount.Value;
                }else{
                    stDownloads.Text=Math.Max(0,int.Parse(stDownloads.Text)+change.downloadCount.Value-n.downloadCount).ToString();
                    n.downloadCount=change.downloadCount.Value;
                }
            };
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
                uploadsPanel.Children.Add(MutedText("No uploads yet. Select Upload notes to share a PDF.",13));
            }else{
                foreach(var n in uploads.notes){
                    var note=n;
                    var row=new Border{CornerRadius=new CornerRadius(14),Padding=new Thickness(12,10,12,10),Margin=new Thickness(0,0,0,8)};
                    row.SetResourceReference(Border.BackgroundProperty,"Reading");
                    var dock=new DockPanel();
                    var actions=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
                    var openBtn=new Button{Content="Open",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    openBtn.Click+=async delegate{Selected=note;await Open(false);};
                    var editBtn=new Button{Content="Edit",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    editBtn.Click+=delegate{RenderEditNote(note);};
                    var delBtn=new Button{Content="Delete",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    delBtn.SetResourceReference(Button.ForegroundProperty,"Alert");
                    delBtn.Click+=async delegate{
                        if(!await ConfirmDelete(note))return;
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
                    var row=new Border{CornerRadius=new CornerRadius(14),Padding=new Thickness(12,10,12,10),Margin=new Thickness(0,0,0,8)};
                    row.SetResourceReference(Border.BackgroundProperty,"Reading");
                    var dock=new DockPanel();
                    var actions=new StackPanel{Orientation=Orientation.Horizontal,VerticalAlignment=VerticalAlignment.Center};
                    var openBtn=new Button{Content="Open",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    openBtn.Click+=async delegate{Selected=note;await Open(false);};
                    var unsaveBtn=new Button{Content="Unsave",Style=(Style)window.Resources["Link"],Margin=new Thickness(4,0,0,0)};
                    unsaveBtn.Click+=async delegate{
                        try{
                            row.Visibility=Visibility.Collapsed;
                            await SetBookmark(note.id,false);
                            if(session!=null && session.user==user && reloadDashboard!=null)await reloadDashboard();
                        }catch(Exception ex){row.Visibility=Visibility.Visible;status.Text=ex.Message;}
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
        };
        await reloadDashboard();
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

    Action cancelDelete;
    Task<bool> ConfirmDelete(Note note){
        var result=new TaskCompletionSource<bool>();
        var shade=new Grid{Background=new SolidColorBrush(Color.FromArgb(120,0,0,0))};
        var body=new StackPanel();
        var panel=new Glass{
            Style=(Style)window.Resources[typeof(Glass)],MaxWidth=440,CornerRadius=new CornerRadius(24),
            Padding=new Thickness(24),VerticalAlignment=VerticalAlignment.Center,Child=body
        };
        panel.SetResourceReference(Border.BackgroundProperty,"Solid");
        body.Children.Add(HeadingText("Delete note?",22));
        var title=MutedText(note.title,16);
        title.MaxHeight=88;title.TextTrimming=TextTrimming.CharacterEllipsis;
        body.Children.Add(title);
        body.Children.Add(MutedText(note.storageProvider=="cloudflare-do"?
            "The uploaded PDF will also be deleted.":"The original file will remain in Google Drive.",14));
        var row=new UniformGrid{Columns=2,Margin=new Thickness(0,20,0,0)};
        var cancel=new Button{Content="Cancel",Margin=new Thickness(0,0,6,0)};
        var delete=new Button{Content="Delete",Style=(Style)window.Resources["Primary"]};
        delete.SetResourceReference(Button.BackgroundProperty,"Alert");
        row.Children.Add(cancel);row.Children.Add(delete);body.Children.Add(row);
        shade.Children.Add(panel);
        var previous=Keyboard.FocusedElement;
        accountBody.IsEnabled=false;
        stage.Children.Add(shade);
        KeyboardNavigation.SetTabNavigation(shade,KeyboardNavigationMode.Cycle);
        Action<bool> complete=accepted=>{
            cancelDelete=null;
            stage.Children.Remove(shade);
            accountBody.IsEnabled=true;
            Keyboard.Focus(previous);
            result.TrySetResult(accepted);
        };
        cancelDelete=()=>complete(false);
        cancel.Click+=delegate{complete(false);};
        delete.Click+=delegate{complete(true);};
        cancel.Focus();
        return result.Task;
    }

    void RenderEditNote(Note existing){
        ((ScrollViewer)((Glass)accountOverlay.Children[0]).Child).ScrollToTop();
        reloadDashboard=null;
        accountBody.Children.Clear();
        accountBody.MinWidth=400;
        accountBody.MaxWidth=580;

        var backBtn=new Button{Content="← Dashboard",Style=(Style)window.Resources["Link"],Margin=new Thickness(0,0,6,0)};
        backBtn.Click+=delegate{RenderDashboard();};

        accountBody.Children.Add(ModalHeader(
            "Edit note",
            "Update the details of your published PDF.",
            backBtn
        ));

        var titleBox=new TextBox{Text=existing.title??""};
        accountBody.Children.Add(FieldLabel("Title *"));
        accountBody.Children.Add(InputBox(titleBox));

        var subjectBox=new TextBox{Text=existing.subject??""};
        accountBody.Children.Add(FieldLabel("Subject *"));
        accountBody.Children.Add(InputBox(subjectBox));

        var row=new UniformGrid{Columns=2,Margin=new Thickness(-6,0,-6,0)};
        var semWrap=new StackPanel{Margin=new Thickness(6,0,6,0)};
        semWrap.Children.Add(FieldLabel("Semester"));
        var semBox=new ComboBox{ItemsSource=Enumerable.Range(1,8).Select(i=>"Semester "+i).ToArray()};
        semBox.SelectedItem=!String.IsNullOrEmpty(existing.semester)?existing.semester:"Semester 1";
        if(semBox.SelectedIndex<0)semBox.SelectedIndex=0;
        semWrap.Children.Add(semBox);

        var catWrap=new StackPanel{Margin=new Thickness(6,0,6,0)};
        catWrap.Children.Add(FieldLabel("Category"));
        var catBox=new ComboBox{ItemsSource=CategoryNames};
        catBox.SelectedItem=!String.IsNullOrEmpty(existing.category)?existing.category:CategoryNames[0];
        if(catBox.SelectedIndex<0)catBox.SelectedIndex=0;
        catWrap.Children.Add(catBox);

        row.Children.Add(semWrap);row.Children.Add(catWrap);
        accountBody.Children.Add(row);

        accountBody.Children.Add(FieldLabel("Branches *"));
        var branchWrap=BranchCheckboxes(existing.branches);
        accountBody.Children.Add(branchWrap);

        var descBox=new TextBox{
            Text=existing.description??"",
            AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MinHeight=70
        };
        accountBody.Children.Add(FieldLabel("Description"));
        accountBody.Children.Add(InputBox(descBox));

        var tagsBox=new TextBox{Text=String.Join(", ",existing.tags??new string[0])};
        accountBody.Children.Add(FieldLabel("Tags (comma separated)"));
        accountBody.Children.Add(InputBox(tagsBox));

        var status=MutedText("",13);
        status.Margin=new Thickness(0,10,0,0);

        var submit=new Button{
            Content="Save changes",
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

            accountBusy=true;submit.IsEnabled=false;
            status.Text="Saving changes…";
            try{
                var note=new{
                    title, subject=subjectText, branches,
                    semester=(string)semBox.SelectedItem, category=(string)catBox.SelectedItem,
                    description=descBox.Text.Trim(), tags
                };
                await ApiAsync<Dictionary<string,object>>("PUT","/api/notes/"+Uri.EscapeDataString(existing.id),note,true);
                await Refresh();
                RenderDashboard();
            }catch(Exception ex){
                status.Text=ex.Message;
            }finally{accountBusy=false;submit.IsEnabled=true;}
        };
        accountBody.Children.Add(submit);
        accountBody.Children.Add(status);
    }

    sealed class UploadItem {
        public string Path,DriveId;
        public TextBox Title;
        public TextBlock State;
        public Button Remove;
        public string Label {get{return Path==null?"Drive · "+DriveId:System.IO.Path.GetFileName(Path);}}
    }

    static object DriveMetadata(string id,string title){
        string url="https://drive.google.com/file/d/"+id;
        return new{
            storageProvider="google-drive-link",storagePath=id,fileName=title+".pdf",fileSize=0,
            fileUrl=url+"/view",previewUrl=url+"/preview",
            downloadUrl="https://drive.google.com/uc?export=download&id="+id
        };
    }

    Border UploadPanel(StackPanel content){
        var panel=new Border{Child=content,
            Padding=new Thickness(16),CornerRadius=new CornerRadius(20),VerticalAlignment=VerticalAlignment.Top};
        panel.SetResourceReference(Border.BackgroundProperty,"Reading");
        return panel;
    }

    void RenderUpload(){
        var shell=(Glass)accountOverlay.Children[0];
        ((ScrollViewer)shell.Child).ScrollToTop();
        reloadDashboard=null;
        accountBody.Children.Clear();
        accountBody.MinWidth=680;
        accountBody.MaxWidth=940;
        var back=new Button{Content="← Dashboard",Style=(Style)window.Resources["Link"]};
        back.Click+=delegate{RenderDashboard();};
        accountBody.Children.Add(ModalHeader("Upload notes","Combine PDFs and public Drive links in one batch.",back));

        var columns=new Grid();
        columns.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(2,GridUnitType.Star)});
        columns.ColumnDefinitions.Add(new ColumnDefinition{Width=new GridLength(3,GridUnitType.Star)});
        var source=new StackPanel();
        var details=new StackPanel();
        var left=UploadPanel(source);
        left.Margin=new Thickness(0,0,14,0);
        var right=UploadPanel(details);
        Grid.SetColumn(right,1);
        columns.Children.Add(left);columns.Children.Add(right);
        accountBody.Children.Add(columns);

        var pick=new Button{Content="Choose PDFs",MinHeight=58,AllowDrop=true};
        source.Children.Add(pick);
        source.Children.Add(MutedText("Or drop PDFs here · 25 MB each"));
        source.Children.Add(FieldLabel("Google Drive links"));
        var links=new TextBox{AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,Height=84,VerticalScrollBarVisibility=ScrollBarVisibility.Auto};
        source.Children.Add(InputBox(links));
        source.Children.Add(MutedText("Paste one PDF link per line. Set access to “Anyone with the link” in Drive."));
        var add=new Button{Content="Add links",Margin=new Thickness(0,10,0,0)};
        source.Children.Add(add);
        var sourceStatus=MutedText("");
        links.TextChanged+=delegate{sourceStatus.Text="";};
        source.Children.Add(sourceStatus);
        source.Children.Add(FieldLabel("Library preview"));
        var preview=HeadingText("Your note title",18);
        var caption=MutedText("");
        source.Children.Add(preview);
        source.Children.Add(caption);
        source.Children.Add(NoticeBox("Public PDFs","Anyone with the link can read your PDFs. Linked files stay in Drive."));

        var items=new List<UploadItem>();
        int completed=0;
        var titles=new StackPanel();
        var heading=HeadingText("Note details",19);
        details.Children.Add(heading);
        details.Children.Add(MutedText("Give each PDF a title. The other details apply to every note."));
        details.Children.Add(titles);
        var subjectBox=new TextBox();
        details.Children.Add(FieldLabel("Subject *"));
        details.Children.Add(InputBox(subjectBox));
        var fields=new UniformGrid{Columns=2,Margin=new Thickness(-4,0,-4,0)};
        var semesterBox=new ComboBox{ItemsSource=Enumerable.Range(1,8).Select(i=>"Semester "+i).ToArray(),SelectedIndex=0};
        var categoryBox=new ComboBox{ItemsSource=CategoryNames,SelectedIndex=0};
        foreach(var box in new[]{semesterBox,categoryBox}){
            var cell=new StackPanel{Margin=new Thickness(4,0,4,0)};
            cell.Children.Add(FieldLabel(box==semesterBox?"Semester":"Category"));
            cell.Children.Add(box);fields.Children.Add(cell);
        }
        details.Children.Add(fields);
        details.Children.Add(FieldLabel("Branches *"));
        var branchesBox=BranchCheckboxes(new[]{branch=="All branches"?"IT":branch});
        details.Children.Add(branchesBox);
        var descriptionBox=new TextBox{AcceptsReturn=true,TextWrapping=TextWrapping.Wrap,MinHeight=60};
        var tagsBox=new TextBox();
        details.Children.Add(FieldLabel("Description"));
        details.Children.Add(InputBox(descriptionBox));
        details.Children.Add(FieldLabel("Tags (comma separated)"));
        details.Children.Add(InputBox(tagsBox));
        var status=MutedText("");
        var submit=new Button{Content="Publish notes",Style=(Style)window.Resources["Primary"],Margin=new Thickness(0,10,0,0)};
        details.Children.Add(status);
        details.Children.Add(submit);

        Action refreshPreview=delegate{
            var first=items.FirstOrDefault();
            preview.Text=first==null || String.IsNullOrWhiteSpace(first.Title.Text)?"Your note title":first.Title.Text.Trim();
            caption.Text=(String.IsNullOrWhiteSpace(subjectBox.Text)?"Subject":subjectBox.Text.Trim())+
                " · "+semesterBox.SelectedItem+" · "+categoryBox.SelectedItem;
            heading.Text=items.Count==0?"Note details":items.Count==1?"1 note":items.Count+" notes";
        };
        subjectBox.TextChanged+=delegate{refreshPreview();};
        semesterBox.SelectionChanged+=delegate{refreshPreview();};
        categoryBox.SelectionChanged+=delegate{refreshPreview();};
        refreshPreview();

        Action<UploadItem[]> append=batch=>{
            if(accountBusy || completed>0)return;
            var keys=new HashSet<string>(items.Select(i=>i.DriveId??i.Path));
            if(batch.Any(i=>!keys.Add(i.DriveId??i.Path))){
                sourceStatus.Text="That PDF or link is already listed.";return;
            }
            sourceStatus.Text="";
            foreach(var item in batch){
                var row=new StackPanel();
                item.Title=new TextBox{Text=item.Path==null?"":Path.GetFileNameWithoutExtension(item.Path)};
                item.Title.TextChanged+=delegate{refreshPreview();};
                item.State=MutedText(item.Label);
                item.Remove=new Button{Content="Remove",Style=(Style)window.Resources["Link"],Padding=new Thickness(8,4,8,4)};
                item.Remove.Click+=delegate{
                    items.Remove(item);titles.Children.Remove(row);refreshPreview();
                };
                var line=new DockPanel();
                DockPanel.SetDock(item.Remove,Dock.Right);
                line.Children.Add(item.Remove);line.Children.Add(InputBox(item.Title));
                row.Children.Add(item.State);row.Children.Add(line);
                items.Add(item);titles.Children.Add(row);
            }
            refreshPreview();
        };
        Action<string[]> addFiles=paths=>{
            try{
                foreach(var path in paths){
                    var file=new FileInfo(path);
                    if(!file.Exists || !file.Extension.Equals(".pdf",StringComparison.OrdinalIgnoreCase) ||
                        file.Length==0 || file.Length>25L*1024*1024){
                        sourceStatus.Text="Choose nonempty PDFs up to 25 MB each.";return;
                    }
                }
                append(paths.Select(path=>new UploadItem{Path=path}).ToArray());
            }catch(Exception ex){sourceStatus.Text=ex.Message;}
        };
        pick.Click+=delegate{
            var dialog=new Microsoft.Win32.OpenFileDialog{Filter="PDF files|*.pdf",Multiselect=true};
            if(dialog.ShowDialog(window)==true)addFiles(dialog.FileNames);
        };
        pick.Drop+=(sender,e)=>{
            var paths=e.Data.GetData(DataFormats.FileDrop) as string[];
            if(paths!=null)addFiles(paths);
        };
        add.Click+=delegate{
            var batch=links.Text.Split(new[]{'\n','\r'},StringSplitOptions.RemoveEmptyEntries)
                .Select(value=>new UploadItem{DriveId=ExtractDriveId(value)}).ToArray();
            if(batch.Length==0 || batch.Any(item=>item.DriveId==null)){
                sourceStatus.Text="Paste a valid Google Drive PDF link on each line.";return;
            }
            append(batch);
            if(batch[0].Title!=null){links.Clear();batch[0].Title.Focus();}
        };
        submit.Click+=async delegate{
            if(accountBusy)return;
            if(!String.IsNullOrWhiteSpace(links.Text)){status.Text="Select Add links first.";links.Focus();return;}
            if(items.Count==0){status.Text="Choose PDFs or add Drive links.";return;}
            var untitled=items.FirstOrDefault(i=>String.IsNullOrWhiteSpace(i.Title.Text));
            if(untitled!=null){status.Text="Enter a title for every PDF.";untitled.Title.Focus();return;}
            var branches=ReadSelectedBranches(branchesBox);
            if(String.IsNullOrWhiteSpace(subjectBox.Text)){status.Text="Enter a subject.";subjectBox.Focus();return;}
            if(branches.Length==0){status.Text="Select at least one branch.";return;}
            accountBusy=true;accountBody.IsEnabled=false;
            try{
                while(completed<items.Count){
                    var item=items[completed];
                    var note=new{
                        title=item.Title.Text.Trim(),subject=subjectBox.Text.Trim(),branches,
                        semester=(string)semesterBox.SelectedItem,category=(string)categoryBox.SelectedItem,
                        description=descriptionBox.Text.Trim(),
                        tags=tagsBox.Text.Split(',').Select(t=>t.Trim()).Where(t=>t.Length>0).ToArray()
                    };
                    status.Text=item.Label;
                    submit.Content="Publishing "+(completed+1)+" of "+items.Count+"…";
                    if(item.Path!=null)await UploadPdfAsync(item.Path,note);
                    else await ApiAsync<Dictionary<string,object>>("POST","/api/notes",
                        new{note,uploadMeta=DriveMetadata(item.DriveId,note.title)},true);
                    completed++;
                    item.State.Text="Published · "+item.Label;
                    item.Title.IsReadOnly=true;
                    if(completed==1){
                        source.IsEnabled=false;
                        foreach(var entry in items)entry.Remove.Visibility=Visibility.Collapsed;
                    }
                }
                submit.IsEnabled=false;
                submit.Content="All notes published";
                await Refresh();
                RenderDashboard();
            }catch(Exception ex){
                if(completed==items.Count)status.Text="Published. Refresh the dashboard to see the notes.";
                else{
                    submit.Content="Retry and continue";
                    status.Text="Paused at "+(completed+1)+" of "+items.Count+". "+ex.Message+" Check your dashboard before retrying.";
                }
            }finally{accountBody.IsEnabled=true;accountBusy=false;}
        };
    }

}
