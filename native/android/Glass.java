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
    Shader glint,shine;
    BitmapShader paper;
    Bitmap source;
    Glass(Screen s,View v,int color,int r){
        screen=s;host=v;tint=color;radius=s.dp(r);
    }
    @Override protected void onBoundsChange(Rect bounds){
        glint=new LinearGradient(0,0,bounds.width()*.36f,Math.max(bounds.height(),1),
            new int[]{screen.dark?0x99ffffff:0xffffffff,0x24ffffff,screen.dark?0x36ffffff:0x503c3c43,0x99ffffff},
            new float[]{0,.45f,.92f,1},Shader.TileMode.CLAMP);
        shine=new LinearGradient(0,0,0,Math.max(1,bounds.height()),
            new int[]{screen.dark?0x24ffffff:0x55ffffff,0x00ffffff,0x00000000,0x15000000},
            new float[]{0,.18f,.86f,1},Shader.TileMode.CLAMP);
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
            if(host.getRootView()==screen.getWindow().getDecorView()){
                host.getLocationInWindow(point);
            }else{
                host.getLocationOnScreen(point);
                screen.getWindow().getDecorView().getLocationOnScreen(origin);
                point[0]-=origin[0];point[1]-=origin[1];
            }
            paint.setShader(paper);
            paint.setColor(Color.WHITE);
            // Older devices draw complete layers instead of hollow rings.
            int stepSize=android.os.Build.VERSION.SDK_INT>=29?1:3;
            for(int i=0;i<=9;i+=stepSize){
                float inset=i*unit*.85f;
                if(2*inset>=Math.min(w,h))break;
                float t=1-i/9f;
                float bend=Math.min(14*unit,.29f*Math.min(w,h))*t*t*(3-2*t);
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
            paint.setColor(screen.surface);
            canvas.drawRoundRect(area,radius,radius,paint);
        }
        area.set(b);area.inset(unit*.5f,unit*.5f);
        paint.setColor(tint);
        canvas.drawRoundRect(area,radius,radius,paint);
        if(!screen.solid){
            paint.setColor(Color.WHITE);
            paint.setShader(shine);
            canvas.drawRoundRect(area,radius,radius,paint);
            paint.setShader(null);
        }
        if(host.isPressed()){
            paint.setColor(screen.dark?0x20ffffff:0x18000000);
            canvas.drawRoundRect(area,radius,radius,paint);
        }
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(unit*1.5f);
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
