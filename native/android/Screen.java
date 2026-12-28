package io.github.hannsraaz.notepilot;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.*;
import android.graphics.drawable.BitmapDrawable;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import java.util.concurrent.*;

abstract class Screen extends Activity {
    boolean dark,solid;
    int ink,accent,muted,pane,inset;
    Bitmap wall;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        dark=getSharedPreferences("ui",MODE_PRIVATE).getBoolean("dark",
            (getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
        solid=getSharedPreferences("ui",MODE_PRIVATE).getBoolean("solid",false);
        ink=dark?0xfff2f6ff:0xff1e293b;
        accent=dark?0xffa8c5e6:0xff5b759e;
        muted=dark?0xffd6e4fa:0xff435572;
        pane=dark?0x82111f36:0x45f9fcff;
        inset=dark?0x88324c72:0x52ebf4ff;
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE|(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR));
    }
    void wallpaper(FrameLayout root,int w,int h){
        if(w<=0||h<=0)return;
        Bitmap image=BitmapFactory.decodeResource(getResources(),dark?R.drawable.night:R.drawable.study);
        wall=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(wall);
        canvas.drawColor(dark?0xff111b2b:0xfff8f9fc);
        float scale=Math.max((float)w/image.getWidth(),(float)h/image.getHeight());
        float width=image.getWidth()*scale;
        float left=(w-width)*(w>dp(900)?.74f:1);
        Paint p=new Paint(Paint.FILTER_BITMAP_FLAG);
        p.setAlpha(solid?24:dark?90:120);
        canvas.drawBitmap(image,null,new RectF(left,0,left+width,image.getHeight()*scale),p);
        image.recycle();
        root.setBackground(new BitmapDrawable(getResources(),wall));
    }
    LinearLayout stack(boolean vertical){
        LinearLayout l=new LinearLayout(this);
        l.setOrientation(vertical?LinearLayout.VERTICAL:LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }
    void add(LinearLayout parent,View v,int weight){
        boolean column=parent.getOrientation()==LinearLayout.VERTICAL;
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(column?-1:weight>0?0:-2,column&&weight>0?0:-2,weight);
        p.setMargins(dp(3),dp(3),dp(3),dp(3));
        parent.addView(v,p);
    }
    LinearLayout screen(){
        FrameLayout root=new FrameLayout(this);
        root.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob)->{
            if(wall==null||r-l!=or-ol||b-t!=ob-ot)wallpaper(root,r-l,b-t);
        });
        LinearLayout body=stack(true);
        body.setPadding(dp(5),dp(4),dp(5),dp(2));
        root.addView(body,-1,-1);
        root.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
        return body;
    }
    void lens(View v,int color,int radius){
        v.setBackground(new Glass(this,v,color,radius));
        v.setElevation(dp(3));
        if(android.os.Build.VERSION.SDK_INT>=28){
            v.setOutlineAmbientShadowColor(0xff6a7c99);v.setOutlineSpotShadowColor(0xff506782);
        }
    }
    TextView text(String s,int size,boolean bold){
        TextView t=new TextView(this);
        t.setText(s);t.setTextSize(size);t.setTextColor(ink);t.setIncludeFontPadding(false);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    Button button(String s,boolean primary,View.OnClickListener click){
        Button b=new Button(this);
        b.setText(s);b.setTextSize(14);b.setAllCaps(false); b.setMinWidth(0); b.setMinimumWidth(0);
        b.setMinHeight(dp(44));b.setMinimumHeight(dp(44));b.setStateListAnimator(null);
        b.setTextColor(primary?Color.WHITE:ink);
        lens(b,primary?0xe2405e89:inset,22);
        b.setPadding(dp(12),dp(8),dp(12),dp(8));b.setOnClickListener(click);
        return b;
    }
    void message(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    @Override protected void onDestroy(){worker.shutdown();super.onDestroy();}
}
