using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace NotePilot {
    // Fast Liquid Glass surface: draws one wallpaper pass for the body and cached
    // bands for the refracted rim, with shared frozen pens/brushes and no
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
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(36,255,255,255),.52));
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(61,60,60,67),.94));
            lightGrad.GradientStops.Add(new GradientStop(Color.FromArgb(150,255,255,255),1));
            lightGrad.Freeze();
            edgeLight=new Pen(lightGrad,1.25); edgeLight.Freeze();

            var darkGrad=new LinearGradientBrush{StartPoint=new Point(.25,0),EndPoint=new Point(.72,1)};
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(132,255,255,255),0));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(36,255,255,255),.52));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(61,60,60,67),.94));
            darkGrad.GradientStops.Add(new GradientStop(Color.FromArgb(150,255,255,255),1));
            darkGrad.Freeze();
            edgeDark=new Pen(darkGrad,1.25); edgeDark.Freeze();

            var sLight=new LinearGradientBrush(Color.FromArgb(82,255,255,255),Colors.Transparent,90);
            sLight.GradientStops.Add(new GradientStop(Colors.Transparent,.18));
            sLight.GradientStops.Add(new GradientStop(Color.FromArgb(22,0,0,0),1));
            sLight.Freeze(); shineLight=sLight;

            var sDark=new LinearGradientBrush(Color.FromArgb(40,255,255,255),Colors.Transparent,90);
            sDark.GradientStops.Add(new GradientStop(Colors.Transparent,.18));
            sDark.GradientStops.Add(new GradientStop(Color.FromArgb(22,0,0,0),1));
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
                dc.DrawRectangle(night?Brushes.Black:Brushes.White,null,new Rect(0,0,w,h));
                var mask=new RadialGradientBrush(Color.FromArgb(255,0,0,0),Color.FromArgb(102,0,0,0)){
                    Center=new Point(.92,.23),GradientOrigin=new Point(.92,.23),RadiusX=.58,RadiusY=.38};
                mask.GradientStops.Add(new GradientStop(Color.FromArgb(255,0,0,0),.48));
                dc.PushOpacityMask(mask);
                dc.DrawImage(art,new Rect((w-art.Width*scale)*.74,0,art.Width*scale,art.Height*scale));
                dc.Pop();
            }
            var target=new RenderTargetBitmap(w,h,96,96,PixelFormats.Pbgra32);
            target.Render(visual); target.Freeze();
            // Keep the wallpaper sharp so the refracted rim remains visible.
            paper=target;
            var bg=new ImageBrush(target); bg.Freeze();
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

        // Scrolling changes the wallpaper sample, but the lens outline stays fixed.
        readonly GeometryGroup[] rings=new GeometryGroup[5];
        Rect ringBox;
        double ringRadius;
        protected override void OnRender(DrawingContext dc){
            double w=ActualWidth,h=ActualHeight,r=CornerRadius.TopLeft;
            if(w<2||h<2)return;
            Rect box=new Rect(.5,.5,w-1,h-1);
            if(paper!=null && stage!=null && stage.IsAncestorOf(this) && !SystemParameters.HighContrast){
                Point p=TranslatePoint(new Point(),stage);
                if(p.Y+h<-20 || p.Y>stage.ActualHeight+20)return;
                last=p;

                // Single interior wallpaper sample (no stacked overdraw)
                double rim=Math.Min(15.0,Math.Min(w,h)*.30);
                Rect inner=box; inner.Inflate(-rim,-rim);

                // The stage stretches the previous wallpaper during a resize.
                double sx=paper.Width/stage.ActualWidth, sy=paper.Height/stage.ActualHeight;
                Rect srcBody=new Rect(p.X*sx,p.Y*sy,box.Width*sx,box.Height*sy);
                var bodyBrush=new ImageBrush(paper){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=srcBody};
                bodyBrush.Freeze();
                dc.DrawRoundedRectangle(bodyBrush,null,box,r,r);

                // Sample farther inward near the outline and taper to a clear center.
                // Only the narrow bands are redrawn. Geometry survives scrolling.
                if(inner.Width>2 && inner.Height>2 && r>0){
                    bool resize=ringBox!=box || ringRadius!=r;
                    ringBox=box;ringRadius=r;
                    double step=rim/rings.Length;
                    for(int i=0;i<rings.Length;i++){
                        double t=1.0-(i+.5)/rings.Length;
                        double offset=rim*t*t*(3-2*t);
                        Rect srcRim=box;srcRim.Offset(p.X,p.Y);srcRim.Inflate(-offset,-offset);
                        srcRim.Scale(sx,sy);
                        if(resize || rings[i]==null){
                            Rect outer=box;outer.Inflate(-i*step,-i*step);
                            Rect hole=outer;hole.Inflate(-step,-step);
                            double ro=Math.Max(0,r-i*step),ri=Math.Max(0,ro-step);
                            var band=new GeometryGroup{FillRule=FillRule.EvenOdd};
                            band.Children.Add(new RectangleGeometry(outer,ro,ro));
                            band.Children.Add(new RectangleGeometry(hole,ri,ri));
                            band.Freeze();rings[i]=band;
                        }
                        var sample=new ImageBrush(paper){ViewboxUnits=BrushMappingMode.Absolute,Viewbox=srcRim};
                        sample.Freeze();
                        dc.DrawGeometry(sample,null,rings[i]);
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
