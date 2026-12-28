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

public class Note {
    public string id {get;set;}
    public string[] tags {get;set;}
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
    readonly ComboBox branch,semester,subject;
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
        window.Icon=Picture("logo");
        list=UI<Canvas>("Notes"); saved=UI<CheckBox>("Saved"); search=UI<TextBox>("Search");
        semester=UI<ComboBox>("Semester"); subject=UI<ComboBox>("Subject"); branch=UI<ComboBox>("Branch");
        branch.ItemsSource=new[]{"All branches","IT","CSE","ECE","ME"};
        semester.ItemsSource=new[]{"All semesters"}.Concat(Enumerable.Range(1,8).Select(i=>"Semester "+i));
        branch.SelectedIndex=semester.SelectedIndex=0;
        catalog=Load("catalog.json",catalog);
        marks=new HashSet<string>(Load("saved.json",new string[0]));
        branch.SelectionChanged+=delegate{Filter(true);Home();};
        semester.SelectionChanged+=delegate{Filter(true);};
        subject.SelectionChanged+=delegate{Filter(false);};
        search.TextChanged+=delegate{Filter(false);};
        saved.Click+=delegate{Filter(false);};
        Setup();
        Btn("Refresh").Click+=async delegate{await Refresh();};
        Btn("Bookmark").Click+=async delegate{
            var n=Selected;
            var user=session==null?null:session.user;
            Btn("Bookmark").IsEnabled=false;
            try{
                bool add=!marks.Contains(n.id);
                if(user!=null){
                    string route="/api/notes/"+Uri.EscapeDataString(n.id);
                    var current=await ApiAsync<Dictionary<string,bool>>("GET",route+"/engagement",null,true);
                    if(session==null||session.user!=user)return;
                    if(current["saved"]!=add){
                        var result=await ApiAsync<Dictionary<string,bool>>("POST",route+"/save",new{},true);
                        if(session==null||session.user!=user)return;
                        add=result["saved"];
                    }
                }
                if(add)marks.Add(n.id);else marks.Remove(n.id);
                if(user==null)Store("saved.json",marks);
                Filter(false);
            }catch(Exception){Label("Message").Text="Could not update saved notes. Please try again.";}
            finally{Btn("Bookmark").IsEnabled=true;}
        };
        Btn("Read").Click+=async delegate{await Open(false);};
        Btn("Export").Click+=async delegate{await Open(true);};
        Filter(true);
    }
    async Task Refresh(){
        Btn("Refresh").IsEnabled=false;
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
        Btn("Refresh").IsEnabled=true;Home();
        if(session!=null && session.user!=null)await SyncMarks(session.user);
        Filter(true);
    }
    void Filter(bool reset){
        if(filtering)return;
        filtering=true;
        var old=Selected;
        var group=catalog.Where(n=>InBranch(n) &&
            (semester.SelectedIndex==0 || n.semester==(string)semester.SelectedItem));
        if(reset){
            var prev=subject.SelectedItem;
            subject.ItemsSource=new[]{"All subjects"}.Concat(group.Select(n=>n.subject).Where(s=>!String.IsNullOrEmpty(s)).Distinct().OrderBy(s=>s)).ToArray();
            subject.SelectedItem=prev;
            if(subject.SelectedIndex<0)subject.SelectedIndex=0;
        }
        Label("Hint").Visibility=search.Text.Length==0?Visibility.Visible:Visibility.Hidden;
        var results=group.Where(n=>(subject.SelectedIndex==0 || n.subject==(string)subject.SelectedItem)
            && (category.SelectedIndex==0||n.category==(string)category.SelectedItem)
            && (saved.IsChecked!=true || marks.Contains(n.id))
            && (n.title+" "+n.Summary+" "+n.description+" "+n.category).IndexOf(search.Text.Trim(),StringComparison.OrdinalIgnoreCase)>=0).ToList();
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
        Label("Info").Text=n.category+"   ·   "+String.Join(", ",n.branches??new string[0])+"\n\n"+n.description;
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
                var dlg=new Microsoft.Win32.SaveFileDialog {Filter="PDF files|*.pdf",FileName="NotePilot.pdf"};
                if(dlg.ShowDialog(window)==true){
                    if(!dlg.FileName.EndsWith(".pdf",StringComparison.OrdinalIgnoreCase))throw new IOException();
                    File.Copy(file,dlg.FileName,true);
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
        p.window.Loaded+=async delegate{
            await p.Refresh();
            if(!test)return;
            try{
                if(p.state!="Library" || p.Selected==null)throw new Exception(p.state);
                p.Preview("Windows-Light");p.Theme(true);p.Preview("Windows-Dark");
                p.Go("Library");
                await System.Windows.Threading.Dispatcher.Yield(System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                p.Preview("Windows-Library");
                var n=p.Selected;
                ((NoteAction)p.window.Tag).Execute(n);
                if(p.UI<Grid>("Overlay").Visibility!=Visibility.Visible || p.Label("Heading").Text!=n.title)
                    throw new Exception("Note details");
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
                p.semester.SelectedItem=n.semester; p.subject.SelectedItem=n.subject; p.search.Text=n.title;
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
