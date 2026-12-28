using System;
using System.IO;
using System.Collections.Generic;
using System.Windows.Threading;
using System.Linq;
using System.Windows;
using System.Windows.Input;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using NotePilot;

class NoteAction : ICommand {
    readonly Action<Note> run;
    public NoteAction(Action<Note> action){run=action;}
    public bool CanExecute(object n){return n is Note;}
    public void Execute(object n){run((Note)n);}
    public event EventHandler CanExecuteChanged {add{} remove{}}
}
partial class Pilot {
    Grid stage;
    ScrollViewer page;
    ComboBox category;
    readonly BitmapImage light=Picture("art"),night=Picture("night");
    bool dark;
    void Setup(){
        stage=UI<Grid>("Stage");
        page=UI<ScrollViewer>("Page");
        category=UI<ComboBox>("Category");
        category.ItemsSource=new[]{"All categories","Lecture Notes","Exam Prep","Lab Manual","Assignment Guide","Reference","Project Notes"};
        category.SelectedIndex=0;
        category.SelectionChanged+=delegate{Filter(false);};
        window.Tag=new NoteAction(Show);
        page.Tag=new NoteAction(async n=>{Show(n);await Open(false);});
        Btn("Home").Click+=delegate{page.ScrollToTop();};
        Btn("Semesters").Click+=delegate{Go("SemesterTitle");};
        foreach(string name in new[]{"Browse","BrowseNav","Submit"})Btn(name).Click+=delegate{Go("Library");};
        Btn("All").Click+=delegate{Choose(0);};
        LoadSession();
        UpdateAccountBadge();
        foreach(string name in new[]{"Upload","UploadNav"})Btn(name).Click+=delegate{OpenAccount("upload");};
        Btn("Downloads").Click+=delegate{
            var options=new ContextMenu{PlacementTarget=Btn("Downloads"),Placement=PlacementMode.Bottom};
            var desktop=new MenuItem{Header="Windows installer"};
            desktop.Click+=delegate{Web("downloads/NotePilot-Setup.exe?v=2");};
            var phone=new MenuItem{Header="Android APK"};
            phone.Click+=delegate{Web("downloads/NotePilot-Android.apk");};
            options.Items.Add(desktop);options.Items.Add(phone);options.IsOpen=true;
        };
        Btn("Account").Click+=delegate{OpenAccount("dashboard");};
        Btn("Find").Click+=delegate{Go("Library");search.Focus();};
        Btn("Close").Click+=delegate{Close();};
        window.PreviewKeyDown+=(sender,e)=>{
            if(e.Key==Key.Escape){Close();CloseAccount();}
            if(e.Key==Key.K && Keyboard.Modifiers==ModifierKeys.Control){Close();CloseAccount();Go("Library");search.Focus();e.Handled=true;}
        };
        repaint.Tick+=delegate{PaintWallpaper();};
        stage.SizeChanged+=delegate{
            Layout();
            repaint.Stop();
            if(stage.Background==null) PaintWallpaper();
            else repaint.Start();
        };
        list.SizeChanged+=delegate{UpdateCards();};
        page.ScrollChanged+=delegate{UpdateCards();Glass.Redraw(page);};
        Btn("Theme").Click+=delegate{
            Theme(!dark);
            try{Store("dark.json",dark);}catch(IOException){}
        };
        Theme(Load("dark.json",false));Home();
    }
    void Theme(bool value){
        dark=value;
        Btn("Theme").Content=dark?"☾":"☼";
        string[] names={"Ink","Accent","Muted","Pane","Inset","Solid"};
        string[] palette=dark?new[]{"#F2F6FF","#A8C5E6","#D6E4FA","#68111F36","#80324C72","#192840"}:
            new[]{"#1E293B","#5B759E","#435572","#45F9FCFF","#5DEBF4FF","#F8F9FC"};
        for(int i=0;i<names.Length;i++)window.Resources[names[i]]=new BrushConverter().ConvertFromString(palette[i]);
        Layout();
        PaintWallpaper();
    }
    readonly DispatcherTimer repaint=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(120)};
    void PaintWallpaper(){
        repaint.Stop();
        Glass.Paint(stage,dark?night:light,dark);
    }
    void Layout(){
        UI<UniformGrid>("Tiles").Columns=stage.ActualWidth<1100?4:8;
        UpdateCards();
        Btn("Find").Content=stage.ActualWidth<1020?"⌕":"⌕  Search notes...    Ctrl K";
        Btn("Downloads").Visibility=stage.ActualWidth<940?Visibility.Collapsed:Visibility.Visible;
    }
    // Keep the full scroll range, but reuse one viewport of cards plus buffer
    // rows. A circular pool lets overlapping rows keep their bindings on scroll.
    const double CardHeight=280;
    List<Note> filteredNotes=new List<Note>();
    List<Note> displayedNotes;
    int firstCard, poolSize;
    double cardWidth;
    void UpdateCards(){
        int columns=stage.ActualWidth<1060?2:3;
        int rows=(filteredNotes.Count+columns-1)/columns;
        list.Height=rows*CardHeight;
        if(list.ActualWidth<=0 || page.ViewportHeight<=0)return;
        double y=list.TranslatePoint(new Point(),page).Y;
        int capacity=(int)Math.Ceiling(page.ViewportHeight/CardHeight)+3;
        int first=Math.Max(0,Math.Min(rows-capacity,(int)Math.Floor(-y/CardHeight)-1));
        int slots=capacity*columns;
        int start=first*columns;
        double width=list.ActualWidth/columns;
        if(displayedNotes==filteredNotes && firstCard==start && poolSize==slots && cardWidth==width)return;
        displayedNotes=filteredNotes;
        firstCard=start;
        poolSize=slots;
        cardWidth=width;

        int end=Math.Min(start+slots,filteredNotes.Count);
        while(list.Children.Count<Math.Min(slots,filteredNotes.Count)){
            list.Children.Add(new ContentPresenter{
                ContentTemplate=(DataTemplate)list.Resources["NoteCard"],Height=CardHeight
            });
        }
        for(int offset=0;offset<list.Children.Count;offset++){
            int index=start+offset;
            int slot=offset>=slots ? offset : index%slots;
            var card=(ContentPresenter)list.Children[slot];
            if(index>=end){
                card.Visibility=Visibility.Collapsed;
                continue;
            }
            card.Visibility=Visibility.Visible;
            if(card.Content!=filteredNotes[index]){
                if(card.IsKeyboardFocusWithin)page.Focus();
                card.Content=filteredNotes[index];
            }
            KeyboardNavigation.SetTabNavigation(card,KeyboardNavigationMode.Local);
            KeyboardNavigation.SetTabIndex(card,index);
            card.Width=width;
            Canvas.SetLeft(card,(index%columns)*width);
            Canvas.SetTop(card,(index/columns)*CardHeight);
        }
    }
    void Web(string route){System.Diagnostics.Process.Start("https://hannsraaz.github.io/note-pilot/"+route);}
    void Go(string name){
        window.UpdateLayout();
        page.ScrollToVerticalOffset(page.VerticalOffset+UI<FrameworkElement>(name).TranslatePoint(new Point(),page).Y-96);
    }
    void Choose(int i){
        filtering=true;
        try{
            subject.SelectedIndex=0;category.SelectedIndex=0;search.Clear();saved.IsChecked=false;
            semester.SelectedIndex=i;
        }finally{filtering=false;}
        Filter(true);Go("Library");
        if(i!=0 && subject.Items.Count>1)subject.IsDropDownOpen=true;
    }
    bool InBranch(Note n){return branch.SelectedIndex==0||(n.branches!=null&&n.branches.Contains((string)branch.SelectedItem));}
    StackPanel Pair(string title,string caption){
        var box=new StackPanel{VerticalAlignment=VerticalAlignment.Center};
        box.Children.Add(new TextBlock{Text=title,TextTrimming=TextTrimming.CharacterEllipsis,FontWeight=FontWeights.Medium});
        var sub=new TextBlock{Text=caption,Margin=new Thickness(0,5,0,0),FontSize=13,TextTrimming=TextTrimming.CharacterEllipsis};
        sub.SetResourceReference(TextBlock.ForegroundProperty,"Muted");box.Children.Add(sub);
        return box;
    }
    void Home(){
        var tiles=UI<UniformGrid>("Tiles");
        var rows=UI<StackPanel>("Recent");
        tiles.Children.Clear();rows.Children.Clear();
        var notes=catalog.Where(InBranch).ToList();
        for(int i=1;i<=8;i++){
            int index=i;
            string title="Semester "+i;
            int count=notes.Count(n=>n.semester==title);
            var tile=new Button{Height=82,Margin=new Thickness(6,0,6,10),HorizontalContentAlignment=HorizontalAlignment.Left};
            tile.Content=Pair(title,count+(count==1?" note":" notes"));
            tile.Click+=delegate{Choose(index);};tiles.Children.Add(tile);
        }
        foreach(var item in notes.Take(5)){
            var row=new DockPanel{Height=70};
            var arrow=new Button{Content="↓",FontSize=20,Style=(Style)window.Resources["Link"],ToolTip="Save PDF"};
            arrow.Click+=async delegate{Show(item);await Open(true);};
            DockPanel.SetDock(arrow,Dock.Right);row.Children.Add(arrow);
            var icon=new TextBlock{Text="▤",FontSize=19,Margin=new Thickness(15,0,16,0),VerticalAlignment=VerticalAlignment.Center};
            icon.SetResourceReference(TextBlock.ForegroundProperty,"Accent");row.Children.Add(icon);
            var open=new Button{Content=Pair(item.title,item.Summary),HorizontalContentAlignment=HorizontalAlignment.Left,Style=(Style)window.Resources["Link"]};
            open.Click+=delegate{Show(item);};row.Children.Add(open);
            rows.Children.Add(new Border{Child=row,BorderThickness=new Thickness(0,0,0,1),BorderBrush=new SolidColorBrush(Color.FromArgb(35,112,138,172))});
        }
        if(notes.Count==0)rows.Children.Add(new TextBlock{Text=state,Margin=new Thickness(16)});
    }
    void Show(Note note){
        Selected=note;Details();
        UI<Grid>("Overlay").Visibility=Visibility.Visible;
        UI<Glass>("Toolbar").IsEnabled=false;page.IsEnabled=false;Btn("Close").Focus();
    }
    void Close(){UI<Grid>("Overlay").Visibility=Visibility.Collapsed;UI<Glass>("Toolbar").IsEnabled=true;page.IsEnabled=true;}
    void Preview(string name){
        window.UpdateLayout();
        var shot=new RenderTargetBitmap((int)stage.ActualWidth,(int)stage.ActualHeight,96,96,PixelFormats.Pbgra32);
        shot.Render(stage);
        var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(shot));
        using(var stream=File.Create(Path.Combine(dir,name+".png")))png.Save(stream);
    }
}
