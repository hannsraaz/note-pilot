using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace NotePilot {
    // Fast Liquid Glass surface: draws one wallpaper pass for the body and one
    // ring pass for the refracted rim, with shared frozen pens/brushes and no
    // global LayoutUpdated churn.
    public class Glass : Border {
        static readonly System.Collections.Generic.HashSet<Glass> live=new System.Collections.Generic.HashSet<Glass>();
        static BitmapSource paper;
        static FrameworkElement stage;
        static bool dark;

        static readonly Pen edgeLight, edgeDark;
        static readonly Brush shineLight, shineDark;

        static Glass(){
            var lightGrad=new LinearGradientBrush{StartPoint=new Point(.25,0),EndPoint=new Point(.72,1)};
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(254,255,255,255),0));
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(50,170,188,218),.52));
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(87,105,132,166),.94));
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(166,255,255,255),1));
            lightGrad.Freeze();
            edgeLight=new Pen(lightGrad,1.25); edgeLight.Freeze();

            var darkGrad=new LinearGradientBrush{StartPoint=new Point(.25,0),EndPoint=new Point(.72,1)};
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(132,255,255,255),0));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(50,170,188,218),.52));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(87,105,132,166),.94));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(166,255,255,255),1));
            darkGrad.Freeze();
            edgeDark=new Pen(darkGrad,1.25); edgeDark.Freeze();

            var sLight=new LinearGradientBrush(Color.FromArgb(82,255,255,255),Colors.Transparent,90);
            sLight.GradientStops.Add(new GradientStop(Colors.Transparent,.18));
            sLight.GradientStops.Add(new GradientStop(Color.FromArgb(24,53,80,120),1));
            sLight.Freeze(); shineLight=sLight;

            var sDark=new LinearGradientBrush(Color.FromArgb(32,255,255,255),Colors.Transparent,90);
            sDark.GradientStops.Add(new GradientStop(Colors.Transparent,.18));
            sDark.GradientStops.Add(new GradientStop(Color.FromArgb(24,53,80,120),1));
            sDark.Freeze(); shineDark=sDark;
        }

        Point last=new Point(double.NaN,double.NaN);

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
            var bg=new ImageBrush(paper); bg.Freeze();
            host.Background=bg;
            Redraw(host,true);
        }

        public static void Redraw(Visual root){Redraw(root,false);}

        public static void Redraw(Visual root,bool force){
            if(root==null || stage==null)return;
            foreach(var g in live){
                if(!g.IsVisible || !root.IsAncestorOf(g) || !stage.IsAncestorOf(g))continue;
                Point p=g.TranslatePoint(new Point(),stage);
                if(p.Y+g.ActualHeight<-20 || p.Y>stage.ActualHeight+20){
                    g.last=new Point(double.NaN,double.NaN);
                    continue;
                }
                if(force || double.IsNaN(g.last.X) || Math.Abs(p.X-g.last.X)>=1 || Math.Abs(p.Y-g.last.Y)>=1){
                    g.last=p;
                    g.InvalidateVisual();
                }
            }
        }

        public Glass(){
            Unloaded+=delegate{live.Remove(this);};
            Loaded+=delegate{
                live.Add(this);
                if(stage!=null && stage.IsAncestorOf(this)){
                    last=TranslatePoint(new Point(),stage);
                    InvalidateVisual();
                }
            };
        }

        protected override void OnRender(DrawingContext dc){
            double w=ActualWidth,h=ActualHeight,r=CornerRadius.TopLeft;
            if(w<2||h<2)return;
            Rect box=new Rect(.5,.5,w-1,h-1);
            if(paper!=null && stage!=null && stage.IsAncestorOf(this) && !SystemParameters.HighContrast){
                Point p=TranslatePoint(new Point(),stage);
                if(p.Y+h<-20 || p.Y>stage.ActualHeight+20)return;
                last=p;

                // Single interior wallpaper sample (no stacked overdraw)
                double rim=Math.Min(6.0,Math.Min(w,h)*.16);
                Rect inner=box; inner.Inflate(-rim,-rim);
                double innerR=Math.Max(0,r-rim);

                // The stage stretches the previous wallpaper during a resize.
                double sx=paper.Width/stage.ActualWidth, sy=paper.Height/stage.ActualHeight;
                Rect srcBody=new Rect(p.X*sx,p.Y*sy,box.Width*sx,box.Height*sy);
                var bodyBrush=new ImageBrush(paper){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=srcBody};
                bodyBrush.Freeze();
                dc.DrawRoundedRectangle(bodyBrush,null,box,r,r);

                // One refracted rim ring around the edge using EvenOdd fill
                if(inner.Width>2 && inner.Height>2){
                    double offset=Math.Min(8.0,Math.Min(w,h)*.18);
                    Rect srcRim=box; srcRim.Offset(p.X,p.Y); srcRim.Inflate(-offset,-offset);
                    srcRim.Scale(sx,sy);
                    if(srcRim.Width>0 && srcRim.Height>0){
                        var ring=new GeometryGroup{FillRule=FillRule.EvenOdd};
                        ring.Children.Add(new RectangleGeometry(box,r,r));
                        ring.Children.Add(new RectangleGeometry(inner,innerR,innerR));
                        ring.Freeze();
                        var rimBrush=new ImageBrush(paper){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=srcRim};
                        rimBrush.Freeze();
                        dc.DrawGeometry(rimBrush,null,ring);
                    }
                }
            }else{
                dc.DrawRoundedRectangle(dark?Brushes.Black:Brushes.White,null,box,r,r);
            }

            dc.DrawRoundedRectangle(Background,dark?edgeDark:edgeLight,box,r,r);
            dc.DrawRoundedRectangle(dark?shineDark:shineLight,null,box,r,r);
        }
    }
}
