package io.github.hannsraaz.notepilot;

import android.graphics.*;
import android.graphics.drawable.Drawable;
import android.view.View;

// Lens over the fixed study paper. Sample farther inward at the very edge,
// reducing displacement quadratically to zero before reaching the clear center.
final class Glass extends Drawable {
    final Screen screen;
    final View host;
    final int tint;
    final float radius;
    final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
    final RectF area=new RectF(),hole=new RectF();
    final int[] point=new int[2],origin=new int[2];
    final Matrix matrix=new Matrix();
    Shader glint;
    BitmapShader paper;
    Bitmap source;
    Glass(Screen s,View v,int color,int r){
        screen=s;host=v;tint=color;radius=s.dp(r);
    }
    @Override protected void onBoundsChange(Rect bounds){
        glint=new LinearGradient(0,0,bounds.width()*.36f,Math.max(bounds.height(),1),
            new int[]{screen.dark?0x99ffffff:0xffffffff,0x24d5e2f2,0x526587ae,0x99ffffff},
            new float[]{0,.45f,.92f,1},Shader.TileMode.CLAMP);
    }
    @Override public void draw(Canvas canvas){
        Rect b=getBounds();
        int w=b.width(),h=b.height();
        if(w==0||h==0)return;
        float unit=screen.getResources().getDisplayMetrics().density;
        paint.setStyle(Paint.Style.FILL);
        area.set(b);
        area.inset(unit*.5f,unit*.5f);
        if(screen.wall!=null&&!screen.solid){
            if(source!=screen.wall){
                source=screen.wall;
                paper=new BitmapShader(source,Shader.TileMode.CLAMP,Shader.TileMode.CLAMP);
            }
            // Dialogs have their own window. Sample the activity wallpaper in screen coordinates.
            host.getLocationOnScreen(point);
            screen.getWindow().getDecorView().getLocationOnScreen(origin);
            point[0]-=origin[0];point[1]-=origin[1];
            paint.setShader(paper);
            paint.setColor(Color.WHITE);
            for(int i=0;i<=9;i++){
                float inset=i*unit*.85f;
                if(2*inset>=Math.min(w,h))break;
                float t=1-i/9f;
                float bend=Math.min(10*unit,.21f*Math.min(w,h))*t*t;
                float sx=(w-2*inset)/(w-2*inset-2*bend);
                float sy=(h-2*inset)/(h-2*inset-2*bend);
                matrix.setScale(sx,sy);
                matrix.postTranslate(w*.5f*(1-sx)-point[0]*sx,h*.5f*(1-sy)-point[1]*sy);
                paper.setLocalMatrix(matrix);
                area.set(inset,inset,w-inset,h-inset);
                if(i<9 && android.os.Build.VERSION.SDK_INT>=29){
                    // Skip the center of each ring to avoid repeatedly shading the full card.
                    float step=unit*.85f;
                    hole.set(area);hole.inset(step+.6f,step+.6f);
                    float r=radius-inset;
                    canvas.drawDoubleRoundRect(area,r,r,hole,r-step,r-step,paint);
                }else canvas.drawRoundRect(area,radius-inset,radius-inset,paint);
            }
            paint.setShader(null);
        }else{
            paint.setColor(screen.dark?0xff192840:0xfff8f9fc);
            canvas.drawRoundRect(area,radius,radius,paint);
        }
        area.set(b);area.inset(unit*.5f,unit*.5f);
        paint.setColor(host.isPressed()?0x807994bd:tint);
        canvas.drawRoundRect(area,radius,radius,paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(unit*1.15f);
        paint.setColor(Color.WHITE);
        paint.setShader(glint);
        canvas.drawRoundRect(area,radius,radius,paint);
        paint.setShader(null);
        area.inset(unit,unit);
        paint.setColor(screen.dark?0x11ffffff:0x51ffffff);
        canvas.drawRoundRect(area,radius,radius,paint);
    }
    @Override public void getOutline(Outline outline){outline.setRoundRect(getBounds(),radius);}
    @Override public boolean isStateful(){return true;}
    @Override protected boolean onStateChange(int[] state){invalidateSelf();return true;}
    @Override public void setAlpha(int alpha){}
    @Override public void setColorFilter(ColorFilter filter){}
    @Override public int getOpacity(){return PixelFormat.TRANSLUCENT;}
}
