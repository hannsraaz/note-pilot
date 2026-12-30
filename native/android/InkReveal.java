package io.github.hannsraaz.notepilot;

import android.animation.*;
import android.graphics.*;
import android.view.*;
import android.widget.FrameLayout;
import androidx.core.graphics.PathParser;

// The same 200-unit ink silhouette and droplets as theme-ink in style.css.
final class InkReveal extends View {
    private final Bitmap old;
    private final Path ink=PathParser.createPathFromPathData("M99 14C115 16 117 3 122 6S119 18 130 19Q149 26 165 10C169 9 170 13 166 17Q145 37 164 42C175 47 190 36 186 46S171 53 176 63C184 76 186 75 196 73Q201 74 194 79C180 85 182 91 187 99S178 111 184 121Q187 127 197 131C199 137 180 125 176 136C171 150 190 163 186 167S169 150 158 163Q149 175 158 188C158 192 152 190 149 184Q140 171 127 182C120 189 118 180 111 186S108 200 103 199S104 181 90 185C79 193 77 177 65 182Q56 185 51 195C45 197 54 183 51 176C42 163 30 178 27 174S46 160 31 151Q23 149 11 157C5 156 12 151 17 148Q31 139 16 128C7 122 22 116 11 109S-1 104 2 101Q21 100 14 85C10 74 23 74 19 62Q16 57 3 50C1 44 14 52 21 53Q35 52 28 35C28 26 40 45 50 29Q55 22 45 10C43 3 50 6 54 13Q64 29 74 17C79 10 86 22 91 8Q95 -3 96 7Z");
    private final Path hole=new Path();
    private final Matrix transform=new Matrix();
    private final float x,y;
    private final ValueAnimator timer=ValueAnimator.ofFloat(0,1);
    private float progress;
    private boolean scheduled;
    private final Rect bounds=new Rect();
    private final Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG);
    private final float endScale;

    private InkReveal(ViewGroup root,float x,float y){
        super(root.getContext());
        this.x=x;this.y=y;
        int w=root.getWidth(),h=root.getHeight();
        bounds.set(0,0,w,h);
        // The solid center has radius 82. Let it reach the last corner at the end.
        endScale=(float)(Math.hypot(Math.max(x,w-x),Math.max(y,h-y))+1)/82f;
        double sample=Math.min(1,Math.sqrt(6000000.0/w/h));
        old=Bitmap.createBitmap((int)Math.ceil(w*sample),(int)Math.ceil(h*sample),Bitmap.Config.ARGB_8888);
        Canvas snapshot=new Canvas(old);
        snapshot.scale(old.getWidth()/(float)w,old.getHeight()/(float)h);
        root.draw(snapshot);
        float[] drops={100f,100f,82f,10f,70f,4f,4f,65f,1.5f,34f,21f,3f,71f,8f,5f,136f,9f,2f,176f,29f,5f,188f,22f,2f,193f,110f,4f,185f,146f,3f,169f,177f,5f,128f,193f,3f,77f,194f,3f,36f,185f,4f,6f,135f,5f};
        for(int i=0;i<drops.length;i+=3)ink.addCircle(drops[i],drops[i+1],drops[i+2],Path.Direction.CW);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
    }
    static InkReveal capture(ViewGroup root,float x,float y){
        if(!ValueAnimator.areAnimatorsEnabled() || root.getWidth()==0 || root.getHeight()==0)return null;
        try{return new InkReveal(root,x,y);}
        catch(OutOfMemoryError | IllegalArgumentException unavailable){return null;}
    }
    void start(FrameLayout root,Runnable done){
        root.addView(this,-1,-1);
        setClickable(true);
        timer.setDuration(1100);
        timer.setInterpolator(new android.view.animation.PathInterpolator(.36f,.08f,.32f,1f));
        timer.addUpdateListener(a->{progress=(float)a.getAnimatedValue();invalidate();});
        timer.addListener(new AnimatorListenerAdapter(){
            public void onAnimationEnd(Animator a){
                root.removeView(InkReveal.this);
                done.run();
            }
        });
    }
    @Override protected void onDraw(Canvas canvas){
        // Start only after the new layout has drawn beneath the captured frame.
        if(!scheduled){
            scheduled=true;
            postOnAnimation(timer::start);
        }
        if(getWidth()!=bounds.width() || getHeight()!=bounds.height())return;
        float scale=progress*endScale;
        transform.setScale(scale,scale);
        transform.postTranslate(x-100*scale,y-100*scale);
        ink.transform(transform,hole);
        canvas.save();
        canvas.clipOutPath(hole);
        canvas.drawBitmap(old,null,bounds,paint);
        canvas.restore();
    }
}
