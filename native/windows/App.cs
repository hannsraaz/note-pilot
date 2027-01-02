using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Reflection;
using System.Net.Http;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media.Imaging;
using System.Web.Script.Serialization;
using System.Text.RegularExpressions;

[assembly: AssemblyTitle("Syllo")]
[assembly: AssemblyProduct("Syllo")]
[assembly: AssemblyVersion("2.9.0.0")]
[assembly: AssemblyFileVersion("2.9.0")]
[assembly: AssemblyInformationalVersion("2.9.0")]

public class Note {
    public string id {get;set;}
    public int bookmarkCount {get;set;}
    public int commentCount {get;set;}
    public int likeCount {get;set;}
    public int downloadCount {get;set;}
    public string _updateTime {get;set;}
    public string[] tags {get;set;}
    public string createdAt {get;set;}
    public string searchText {get;set;}
    public string storageProvider {get;set;}
    public string uploaderName {get;set;}
    public string title {get;set;}
    public string description {get;set;}
    public string semester {get;set;}
    public string subject {get;set;}
    public string category {get;set;}
    public string[] branches {get;set;}
    public string downloadUrl {get;set;}
    public string Summary {get{return subject+"   ·   "+semester;}}
}
public class Batch {
    public Note[] notes;
    public string nextCursor;
}
partial class Pilot {
    readonly Window window;
    readonly Canvas list;
    readonly ComboBox semester,subject;
    readonly CheckBox saved;
    readonly TextBox search;
    readonly string dir;
    readonly JavaScriptSerializer json=new JavaScriptSerializer { MaxJsonLength=16000000 };
    readonly HttpClient http=new HttpClient {Timeout=TimeSpan.FromSeconds(60)};
    List<Note> catalog=new List<Note>();
    HashSet<string> marks=new HashSet<string>();
    bool filtering, busy;
    string state="Loading…";
    T UI<T>(string name) where T:class {return (T)window.FindName(name);}
    Button Btn(string name){return UI<Button>(name);}
    TextBlock Label(string name){return UI<TextBlock>(name);}
    Note Selected;
    static Stream Resource(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
    static BitmapImage Picture(string name){
        using(var s=Resource(name)){
            var img=new BitmapImage();
            img.BeginInit(); img.CacheOption=BitmapCacheOption.OnLoad; img.StreamSource=s; img.EndInit();
            return img;
        }
    }
    T Load<T>(string name,T fallback){
        try{return json.Deserialize<T>(File.ReadAllText(Path.Combine(dir,name)));}
        catch(Exception){return fallback;}
    }
    void Store(string name,object value){
        string dest=Path.Combine(dir,name), temp=dest+".tmp";
        File.WriteAllText(temp,json.Serialize(value));
        if(File.Exists(dest)) File.Replace(temp,dest,null); else File.Move(temp,dest);
    }
    Pilot(string folder){
        dir=folder;
        Directory.CreateDirectory(dir);
        using(var stream=Resource("Main.xaml")) window=(Window)XamlReader.Load(stream);
        window.FontFamily=new System.Windows.Media.FontFamily(
            new Uri(AppDomain.CurrentDomain.BaseDirectory), "./fonts/#Poppins, Segoe UI");
        window.Icon=Picture("logo");
        UI<Image>("BrandIcon").Source=window.Icon;
        list=UI<Canvas>("Notes"); saved=UI<CheckBox>("Saved"); search=UI<TextBox>("Search");
        semester=UI<ComboBox>("Semester"); subject=UI<ComboBox>("Subject");
        branch=Load("branch.json","All branches");
        if(!branchCodes.Contains(branch))branch=branchCodes[0];
        semester.ItemsSource=new[]{"All semesters"}.Concat(Enumerable.Range(1,8).Select(i=>"Semester "+i));
        semester.SelectedIndex=0;
        catalog=Load("catalog.json",catalog);
        marks=new HashSet<string>(Load("saved.json",new string[0]));
        semester.SelectionChanged+=delegate{Filter(true);};
        subject.SelectionChanged+=delegate{Filter(false);};
        search.TextChanged+=delegate{Filter(false);};
        saved.Click+=delegate{Filter(false);};
        Setup();
        if(session!=null)marks.Clear();
        foreach(string name in new[]{"HomeRefresh","Refresh"})Btn(name).Click+=async delegate{await Refresh();};
        Btn("Bookmark").Click+=async delegate{
            var n=Selected;
            if(n==null)return;
            try{await SetBookmark(n.id,!marks.Contains(n.id));}
            catch(Exception){Label("Message").Text="Could not confirm bookmark. Please try again.";}
        };
        Btn("Read").Click+=async delegate{await Open(false);};
        Btn("Export").Click+=async delegate{await Open(true);};
        Filter(true);
    }
    async Task Refresh(){
        Btn("HomeRefresh").IsEnabled=Btn("Refresh").IsEnabled=false;
        var sync=session!=null && session.user!=null ? SyncMarks(session.user) : Task.FromResult(0);
        state="Updating…"; Filter(false);
        try{
            var next=new List<Note>();
            string cursor="";
            do{
                string data=await http.GetStringAsync("https://note-pilot-api.hannsraaz.workers.dev/api/notes?paginated=true&limit=100&cursor="+Uri.EscapeDataString(cursor));
                var page=json.Deserialize<Batch>(data);
                next.AddRange(page.notes);
                cursor=page.nextCursor;
            }while(!String.IsNullOrEmpty(cursor));
            catalog=next;
            state="Library";
            Store("catalog.json",catalog);
        }catch(Exception){state=catalog.Count==0?"Couldn’t load notes. Try Refresh":"Showing local library";}
        Btn("HomeRefresh").IsEnabled=Btn("Refresh").IsEnabled=true;Home();
        Filter(true);
        await sync;
    }
    SubjectGroups subjects = new SubjectGroups();
    void Filter(bool reset){
        if(filtering)return;
        filtering=true;
        var old=Selected;
        var group=catalog.Where(n=>InBranch(n) &&
            (semester.SelectedIndex==0 || n.semester==(string)semester.SelectedItem));
        if(reset){
            var prev=subject.SelectedItem as string;
            subjects=new SubjectGroups();
            foreach(var note in group)subjects.Add(note.subject);
            subject.ItemsSource=subjects.Choices();
            subject.SelectedItem=subjects.Resolve(prev);
        }
        Label("Hint").Visibility=search.Text.Length==0?Visibility.Visible:Visibility.Hidden;
        var term=search.Text.Trim();
        var matchingSubjects=subjects.Matching(term);
        var results=group.Where(n=>(subject.SelectedIndex<=0 || subjects.Name(n.subject)==(string)subject.SelectedItem)
            && (category.SelectedIndex==0||n.category==(string)category.SelectedItem)
            && (saved.IsChecked!=true || marks.Contains(n.id))
            && (term.Length==0 || matchingSubjects.Contains(subjects.Name(n.subject)) ||
                String.Join(" ",n.title,n.subject,n.description,n.category,n.semester,
                    String.Join(" ",n.tags??new string[0]),n.searchText).IndexOf(term,StringComparison.OrdinalIgnoreCase)>=0)).ToList();
        filteredNotes=results;
        UpdateCards();
        if(UI<Grid>("Overlay").Visibility!=Visibility.Visible)Selected=results.FirstOrDefault(n=>old!=null && n.id==old.id)??results.FirstOrDefault();
        Label("Status").Text=state+"   ·   "+(results.Count==0?"No matching notes":results.Count==1?"1 note":results.Count+" notes");
        filtering=false; Details();
    }
    void Details(){
        var n=Selected;
        if(n==null)return;
        Label("Heading").Text=n.title;
        Label("Meta").Text=n.Summary;
        string tags=String.Join("  ",(n.tags??new string[0]).Select(t=>"#"+t));
        Label("Info").Text=n.category+"   ·   "+String.Join(", ",n.branches??new string[0])+"\n"+(n.createdAt??"").Split('T')[0]+"  "+tags+"\n\n"+n.description;
        Btn("Bookmark").Content=marks.Contains(n.id)?"Remove from saved":"Save note";
        Label("Message").Text=busy?"Downloading PDF…":"";
    }
    async Task<string> Fetch(Note n){
        string url=n.downloadUrl??"";
        string id,sourceUrl;
        var cf=Regex.Match(url,@"/api/files/([A-Za-z0-9_-]{8,80})(?:\?|$)");
        if(cf.Success){
            id=cf.Groups[1].Value;
            sourceUrl=API_BASE+"/api/files/"+id;
        }else{
            var m=Regex.Match(url,"[?&]id=([A-Za-z0-9_-]{10,150})(?:&|$)");
            if(!m.Success)throw new InvalidDataException();
            id=m.Groups[1].Value;
            sourceUrl="https://drive.usercontent.google.com/download?export=download&confirm=t&id="+id;
        }
        string file=Path.Combine(dir,id+".pdf");
        if(File.Exists(file))return file;
        string tmp=file+"."+Guid.NewGuid()+".part";
        try{
            using(var response=await http.GetAsync(sourceUrl,HttpCompletionOption.ResponseHeadersRead)){
                response.EnsureSuccessStatusCode();
                using(var src=await response.Content.ReadAsStreamAsync())
                using(var dest=File.Create(tmp)){
                    byte[] buf=new byte[65536]; int count;
                    while((count=await src.ReadAsync(buf,0,buf.Length))>0){
                        if(dest.Length+count>104857600)throw new InvalidDataException();
                        await dest.WriteAsync(buf,0,count);
                    }
                    dest.Position=0;
                    foreach(byte b in System.Text.Encoding.ASCII.GetBytes("%PDF-"))
                        if(dest.ReadByte()!=b)throw new InvalidDataException();
                }
            }
            File.Move(tmp,file);
            return file;
        }finally{if(File.Exists(tmp))File.Delete(tmp);}
    }
    async Task Open(bool export){
        var n=Selected;
        if(busy||n==null)return;
        busy=true;
        Btn("Read").IsEnabled=Btn("Export").IsEnabled=false;
        Details();
        try{
            string file=await Fetch(n);
            if(export){
                var dlg=new Microsoft.Win32.SaveFileDialog {Filter="PDF files|*.pdf",FileName="Syllo.pdf"};
                if(dlg.ShowDialog(window)==true){
                    if(!dlg.FileName.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase))throw new IOException();
                    File.Copy(file,dlg.FileName,true);
                    CountExport(n);
                }
            }else System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(file){UseShellExecute=true});
            Label("Message").Text=Selected==n?"Available offline":"";
        }catch(Exception){Label("Message").Text="Couldn’t open this PDF. Check your connection or try Save PDF as…";}
        finally{busy=false; Btn("Read").IsEnabled=Btn("Export").IsEnabled=true;}
    }
    [STAThread] static int Main(string[] args){
        System.Net.ServicePointManager.SecurityProtocol=System.Net.SecurityProtocolType.Tls12;
        var app=new Application();
        bool test=args.Length==2 && args[0]=="--smoke";
        var p=new Pilot(test?args[1]:Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"NotePilot","Library"));
        if(test)p.window.ShowInTaskbar=false;
        if(!test){
            p.liveEnabled=!File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"manual-refresh"));
            p.window.StateChanged+=delegate{p.StartLive();};
            p.window.Closed+=delegate{p.liveEnabled=false;p.StopLive();};
        }
        p.window.Loaded+=async delegate{
            p.StartLive();
            if(File.Exists(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"manual-refresh"))){
                p.state=p.catalog.Count==0?"Select Refresh to load notes":"Showing local library";
                p.Filter(false);
                p.Home();
                if(!test)return;
                p.Preview("Windows-Manual");
            }
            await p.Refresh();
            if(!test)return;
            try{
                if(p.state!="Library" || p.Selected==null)throw new Exception(p.state);
                // Wait for Loaded on the newly generated semester lenses before capture.
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                p.Preview("Windows-Light");
                var toggle=p.Btn("Theme");
                toggle.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if(SystemParameters.ClientAreaAnimation && !SystemParameters.HighContrast){
                    if(p.inkOverlay==null)throw new Exception("Missing ink overlay");
                    toggle.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                    await Task.Delay(380);
                    p.Preview("Windows-Ink");
                    for(int i=0;i<60 && p.inkOverlay!=null;i++)await Task.Delay(50);
                }
                if(!p.dark || p.inkOverlay!=null)throw new Exception("Theme transition failed");
                p.Preview("Windows-Dark");
                p.Btn("Semesters").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if(!p.UI<StackPanel>("SemestersPage").IsVisible || p.list.IsVisible)throw new Exception("Semesters page");
                p.Preview("Windows-Semesters");
                p.Btn("Branch").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                p.Preview("Windows-Branches");
                var options=p.UI<StackPanel>("BranchOptions");
                ((Button)options.Children[1]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if(p.branch!="IT" || !p.UI<StackPanel>("SemestersPage").IsVisible)throw new Exception("Branch selection");
                p.OpenBranches();
                ((Button)options.Children[0]).RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                p.Btn("BackHome").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                if(!p.UI<StackPanel>("HomePage").IsVisible)throw new Exception("Home navigation");
                p.Btn("BrowseNav").RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                // Exercise the real ScrollViewer, including a sub-threshold reversal.
                double extent=p.page.ExtentHeight;
                foreach(int offset in new[]{10,160,150,136,148,0}){
                    p.page.ScrollToVerticalOffset(offset);
                    await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                    bool hidden=offset==160 || offset==150 || offset==148;
                    if(p.barHidden!=hidden || p.page.ExtentHeight!=extent)
                        throw new Exception("Navigation threshold or layout at "+offset);
                    if(offset==160 || offset==136 || offset==0){
                        await Task.Delay(400);
                        if(p.toolbar.Opacity!=(hidden?0:1))throw new Exception("Navigation opacity at "+offset);
                        if(offset!=0)p.Preview(hidden?"Windows-Hidden":"Windows-Returned");
                    }
                }
                p.Go("Library");
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                p.Preview("Windows-Library");
                var n=p.Selected;
                ((NoteAction)p.window.Tag).Execute(n);
                if(p.UI<Grid>("Overlay").Visibility!=Visibility.Visible || p.Label("Heading").Text!=n.title)
                    throw new Exception("Note details");
                var discussion=p.UI<StackPanel>("Discussion");
                if(p.UI<StackPanel>("Ranked").Children.Count!=Math.Min(5,p.catalog.Count)
                    || !discussion.Children.OfType<Button>().Any(b=>Equals(b.Content,"Show comments")))
                    throw new Exception("Missing rankings or discussion");
                var fake=new Update{id=n.id,comment=new Reply{id="local",userName="Student",text="Local test"}};
                p.onDiscussion(fake);p.onDiscussion(fake);
                var replies=discussion.Children.OfType<StackPanel>().Single();
                if(replies.Children.Count!=1)throw new Exception("Duplicate comment");
                p.onDiscussion(new Update{id=n.id,removed="local"});
                p.onDiscussion(fake);
                if(replies.Children.Count!=0)throw new Exception("Removed comment reappeared");
                p.Preview("Windows-Discussion");
                p.Close();
                p.OpenAccount("dashboard");
                p.Preview("Windows-Login");
                var pending=p.BeginApproval();
                var displayed=p.accountBody.Children.OfType<TextBlock>().First();
                for(int i=0;i<100 && displayed.Text=="Getting code…";i++)await Task.Delay(150);
                if(!Regex.IsMatch(displayed.Text,"^[A-HJ-NP-Z2-9]{5}  [A-HJ-NP-Z2-9]{5}$"))
                    throw new Exception("Windows approval did not receive a code");
                p.CancelApproval();
                await pending;
                p.RenderUpload();
                p.Preview("Windows-Upload");
                p.CloseAccount();
                p.window.Width=840;p.window.UpdateLayout();
                p.page.ScrollToEnd();p.window.UpdateLayout();
                var last=p.list.Children.OfType<ContentPresenter>().Single(c=>c.IsVisible && c.Content==p.filteredNotes.Last());
                double top=last.TranslatePoint(new Point(),p.page).Y;
                if(top<0 || top+last.ActualHeight>p.page.ActualHeight+1)throw new Exception("Last card outside viewport");
                p.search.Text=Guid.NewGuid().ToString();p.window.UpdateLayout();
                if(p.list.Height!=0 || p.list.Children.OfType<ContentPresenter>().Any(c=>c.IsVisible))
                    throw new Exception("Stale search results");
                p.search.Clear();
                p.page.ScrollToTop();p.window.UpdateLayout();
                if(p.Btn("Account").ActualWidth<40)throw new Exception("Narrow toolbar");
                p.semester.SelectedItem=n.semester; p.subject.SelectedItem=p.subjects.Name(n.subject); p.search.Text=n.title;
                if(p.Selected==null)throw new Exception("Filter");
                string file=await p.Fetch(n);
                File.WriteAllText(Path.Combine(p.dir,"test.txt"),p.catalog.Count+" notes, PDF bytes "+new FileInfo(file).Length);
                app.Shutdown(0);
            }catch(Exception e){File.WriteAllText(Path.Combine(p.dir,"test.txt"),e.ToString());app.Shutdown(1);}
        };
        if(test){p.window.Left=-5000;p.window.WindowStartupLocation=WindowStartupLocation.Manual;}
        return app.Run(p.window);
    }
}
