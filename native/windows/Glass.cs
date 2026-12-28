using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace NotePilot {
    // The same opaque wallpaper snapshot supplies the stage and every glass lens.
    public class Glass : Border {
        static BitmapSource paper;
        static FrameworkElement stage;
        static bool dark;
        Point last;
        public static void Paint(Panel host,BitmapImage art,bool night){
            stage=host; dark=night;
            int w=(int)Math.Ceiling(host.ActualWidth), h=(int)Math.Ceiling(host.ActualHeight);
            if(w<1||h<1)return;
            double scale=Math.Max(w/art.Width,h/art.Height);
            var visual=new DrawingVisual();
            using(var dc=visual.RenderOpen()){
                dc.DrawRectangle(new SolidColorBrush(night?Color.FromRgb(17,27,43):Color.FromRgb(248,249,252)),null,new Rect(0,0,w,h));
                var mask=new RadialGradientBrush(Color.FromArgb(208,0,0,0),Color.FromArgb(78,0,0,0)){
                    Center=new Point(.92,.23),GradientOrigin=new Point(.92,.23),RadiusX=.58,RadiusY=.38};
                mask.GradientStops.Add(new GradientStop(Color.FromArgb(208,0,0,0),.48));
                dc.PushOpacityMask(mask);
                dc.DrawImage(art,new Rect((w-art.Width*scale)*.74,0,art.Width*scale,art.Height*scale));
                dc.Pop();
            }
            var target=new RenderTargetBitmap(w,h,96,96,PixelFormats.Pbgra32);
            target.Render(visual); target.Freeze(); paper=target;
            host.Background=new ImageBrush(paper);
            Redraw(host);
        }
        public static void Redraw(DependencyObject root){
            if(root is Glass)((Glass)root).InvalidateVisual();
            for(int i=0;i<VisualTreeHelper.GetChildrenCount(root);i++)Redraw(VisualTreeHelper.GetChild(root,i));
        }
        public Glass(){
            LayoutUpdated+=delegate{
                if(stage==null||!IsVisible||!stage.IsAncestorOf(this))return;
                Point p=TranslatePoint(new Point(),stage);
                if(p!=last){last=p;InvalidateVisual();}
            };
        }
        protected override void OnRender(DrawingContext dc){
            double w=ActualWidth,h=ActualHeight,r=CornerRadius.TopLeft;
            if(w<2||h<2)return;
            Rect box=new Rect(.5,.5,w-1,h-1);
            if(paper!=null && stage.IsAncestorOf(this) && !SystemParameters.HighContrast){
                Point p=TranslatePoint(new Point(),stage);
                if(p.Y+h<0||p.Y>stage.ActualHeight)return;
                // Progressively inset the sampled wallpaper at the curved perimeter.
                for(int i=0;i<=8 && i*2+2<Math.Min(w,h);i++){
                    double offset=Math.Min(10,Math.Min(w,h)*.22)*Math.Pow(1-i/8.0,2);
                    Rect band=box;band.Inflate(-i,-i);
                    Rect source=band;source.Offset(p.X,p.Y);source.Inflate(-offset,-offset);
                    var lens=new ImageBrush(paper){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=source};
                    dc.DrawRoundedRectangle(lens,null,band,Math.Max(0,r-i),Math.Max(0,r-i));
                }
            }else dc.DrawRoundedRectangle(dark?Brushes.Black:Brushes.White,null,box,r,r);
            var edge=new LinearGradientBrush();
            edge.StartPoint=new Point(.25,0);edge.EndPoint=new Point(.72,1);
            edge.GradientStops.Add(new GradientStop(Color.FromArgb((byte)(dark?132:254),255,255,255),0));
            edge.GradientStops.Add(new GradientStop(Color.FromArgb(50,170,188,218),.52));
            edge.GradientStops.Add(new GradientStop(Color.FromArgb(87,105,132,166),.94));
            edge.GradientStops.Add(new GradientStop(Color.FromArgb(166,255,255,255),1));
            dc.DrawRoundedRectangle(Background,new Pen(edge,1.3),box,r,r);
            var shine=new LinearGradientBrush(Color.FromArgb((byte)(dark?35:90),255,255,255),Colors.Transparent,90);
            shine.GradientStops.Add(new GradientStop(Colors.Transparent,.18));
            shine.GradientStops.Add(new GradientStop(Color.FromArgb(26,53,80,120),1));
            dc.DrawRoundedRectangle(shine,null,box,r,r);
        }
    }
}
