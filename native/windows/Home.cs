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
using System.Windows.Media.Animation;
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
        Btn("Account").Click+=delegate{OpenAccount("dashboard");};
        Btn("Find").Click+=delegate{Go("Library");search.Focus();};
        Btn("Close").Click+=delegate{Close();};
        window.PreviewKeyDown+=(sender,e)=>{
            if(cancelDelete!=null){
                if(e.Key==Key.Escape){cancelDelete();e.Handled=true;}
                if(e.Key==Key.K && Keyboard.Modifiers==ModifierKeys.Control)e.Handled=true;
                return;
            }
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
        var toggle=Btn("Theme");
        Point? pressed=null;
        toggle.PreviewMouseLeftButtonDown+=(sender,e)=>pressed=e.GetPosition(stage);
        toggle.PreviewKeyDown+=delegate{pressed=null;};
        toggle.Click+=delegate{
            var center=toggle.TranslatePoint(new Point(toggle.ActualWidth/2,toggle.ActualHeight/2),stage);
            SwitchTheme(pressed??center);
            pressed=null;
        };
        Theme(Load("dark.json",false));Home();
    }
    Image inkOverlay;
    // Reuse the site's 200-unit silhouette, droplets and easing curve.
    static Geometry InkShape(){
        var ink=new GeometryGroup{FillRule=FillRule.Nonzero};
        ink.Children.Add(Geometry.Parse("M99 14C115 16 117 3 122 6S119 18 130 19Q149 26 165 10C169 9 170 13 166 17Q145 37 164 42C175 47 190 36 186 46S171 53 176 63C184 76 186 75 196 73Q201 74 194 79C180 85 182 91 187 99S178 111 184 121Q187 127 197 131C199 137 180 125 176 136C171 150 190 163 186 167S169 150 158 163Q149 175 158 188C158 192 152 190 149 184Q140 171 127 182C120 189 118 180 111 186S108 200 103 199S104 181 90 185C79 193 77 177 65 182Q56 185 51 195C45 197 54 183 51 176C42 163 30 178 27 174S46 160 31 151Q23 149 11 157C5 156 12 151 17 148Q31 139 16 128C7 122 22 116 11 109S-1 104 2 101Q21 100 14 85C10 74 23 74 19 62Q16 57 3 50C1 44 14 52 21 53Q35 52 28 35C28 26 40 45 50 29Q55 22 45 10C43 3 50 6 54 13Q64 29 74 17C79 10 86 22 91 8Q95 -3 96 7Z"));
        double[] drops={100,100,82,10,70,4,4,65,1.5,34,21,3,71,8,5,136,9,2,176,29,5,188,22,2,193,110,4,185,146,3,169,177,5,128,193,3,77,194,3,36,185,4,6,135,5};
        for(int i=0;i<drops.Length;i+=3)
            ink.Children.Add(new EllipseGeometry(new Point(drops[i],drops[i+1]),drops[i+2],drops[i+2]));
        ink.Freeze();
        return ink;
    }
    static readonly Geometry inkShape=InkShape();

    void SwitchTheme(Point origin){
        if(inkOverlay!=null)return;
        double w=stage.ActualWidth,h=stage.ActualHeight;
        RenderTargetBitmap snapshot=null;
        if(SystemParameters.ClientAreaAnimation && !SystemParameters.HighContrast && w>0 && h>0 && w*h<10000000){
            try{
                snapshot=new RenderTargetBitmap((int)Math.Ceiling(w),(int)Math.Ceiling(h),96,96,PixelFormats.Pbgra32);
                snapshot.Render(stage);
                snapshot.Freeze();
            }catch(OutOfMemoryException){snapshot=null;}
            catch(InvalidOperationException){snapshot=null;}
        }
        Theme(!dark);
        try{Store("dark.json",dark);}catch(IOException){}
        if(snapshot==null)return;

        // Cut a growing hole in one frozen frame. The live scene below is already themed.
        var scale=new ScaleTransform(.001,.001,100,100);
        var move=new TransformGroup();
        move.Children.Add(scale);
        move.Children.Add(new TranslateTransform(origin.X-100,origin.Y-100));
        var hole=new GeometryGroup{FillRule=FillRule.Nonzero,Transform=move};
        hole.Children.Add(inkShape);
        inkOverlay=new Image{
            Source=snapshot,Stretch=Stretch.Fill,IsHitTestVisible=false,
            Clip=new CombinedGeometry(GeometryCombineMode.Exclude,new RectangleGeometry(new Rect(0,0,w,h)),hole)
        };
        Panel.SetZIndex(inkOverlay,100);
        stage.Children.Add(inkOverlay);
        var grow=new DoubleAnimationUsingKeyFrames();
        grow.KeyFrames.Add(new SplineDoubleKeyFrame(3.5*Math.Max(w,h)/200,
            KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(950)),new KeySpline(.32,.65,.38,1)));
        scale.BeginAnimation(ScaleTransform.ScaleXProperty,grow);
        grow.Completed+=delegate{
            stage.Children.Remove(inkOverlay);
            inkOverlay=null;
        };
        scale.BeginAnimation(ScaleTransform.ScaleYProperty,grow);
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
