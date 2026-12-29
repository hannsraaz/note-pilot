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
        applyPalette();
    }
    void applyPalette(){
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
    // A native dialog keeps Back, outside taps, focus trapping and the IME.
    final class Sheet extends android.app.Dialog {
        final LinearLayout body=stack(true);
        final ScrollView panel=new ScrollView(Screen.this);
        Sheet(String title){
            super(Screen.this,android.R.style.Theme_Material_Dialog_NoActionBar);
            Window window=getWindow();
            window.setBackgroundDrawableResource(android.R.color.transparent);
            window.setDimAmount(.38f);
            window.setWindowAnimations(0);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            setCanceledOnTouchOutside(true);
            panel.setVerticalScrollBarEnabled(false);
            panel.setClipToOutline(true);
            lens(panel,dark?0xdd192840:0xdff8f9fc,28);
            body.setPadding(dp(14),dp(12),dp(14),dp(16));
            LinearLayout header=stack(false);
            header.addView(new Symbol(Screen.this,"logo"),dp(28),dp(30));
            TextView heading=text(title,20,true);
            heading.setPadding(dp(6),0,0,0);
            heading.setTextColor(accent);
            add(header,heading,1);
            Button close=button("×",false,v->cancel());
            close.setContentDescription("Close "+title);
            close.setTextSize(22);
            close.setPadding(0,0,0,0);
            header.addView(close,dp(44),dp(44));
            add(body,header,0);
            panel.addView(body);
            setContentView(panel);
        }
        void explain(String message){
            TextView description=text(message,15,false);
            description.setTextColor(muted);
            description.setPadding(dp(4),dp(4),dp(4),dp(10));
            add(body,description,0);
        }
        void present(){present(false);}
        void present(boolean menu){
            if(isFinishing()||isDestroyed())return;
            show();
            int width=getWindowWidth();
            if(menu){
                getWindow().setGravity(Gravity.TOP|Gravity.END);
                WindowManager.LayoutParams params=getWindow().getAttributes();
                params.x=dp(12);params.y=dp(8);
                getWindow().setAttributes(params);
                panel.setPivotX(Math.min(dp(320),width-dp(24))-dp(32));
                panel.setPivotY(dp(32));
            }
            getWindow().setLayout(Math.min(dp(menu?320:440),width-dp(menu?24:32)),ViewGroup.LayoutParams.WRAP_CONTENT);
            if(android.animation.ValueAnimator.areAnimatorsEnabled()){
                panel.setAlpha(0);panel.setScaleX(menu?.68f:.92f);panel.setScaleY(menu?.68f:.92f);
                panel.animate().alpha(1).scaleX(1).scaleY(1).setDuration(240)
                    .setInterpolator(new android.view.animation.DecelerateInterpolator()).start();
            }
        }
        int getWindowWidth(){
            int width=Screen.this.getWindow().getDecorView().getWidth();
            return width>0?width:getResources().getDisplayMetrics().widthPixels;
        }
    }
    void choose(String title,String[] choices,java.util.function.Consumer<String> select){
        choose(title,choices,null,select);
    }
    void choose(String title,String[] choices,String[] symbols,java.util.function.Consumer<String> select){
        Sheet sheet=new Sheet(title);
        for(int i=0;i<choices.length;i++){
            String choice=choices[i];
            if(symbols!=null){
                LinearLayout row=stack(false);
                lens(row,inset,22);
                row.setMinimumHeight(dp(48));
                row.setPadding(dp(6),dp(4),dp(12),dp(4));
                row.addView(new Symbol(this,symbols[i]),dp(38),dp(36));
                add(row,text(choice,16,false),1);
                row.setFocusable(true);
                row.setContentDescription(choice);
                row.setOnClickListener(v->{sheet.dismiss();select.accept(choice);});
                add(sheet.body,row,0);
                continue;
            }
            Button option=button(choice,false,v->{sheet.dismiss();select.accept(choice);});
            option.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
            option.setMinHeight(dp(48));
            option.setPadding(dp(18),dp(10),dp(16),dp(10));
            option.setTextSize(16);
            add(sheet.body,option,0);
        }
        sheet.present(symbols!=null);
    }
    void confirm(String title,String description,String action,Runnable accept,Runnable cancel){
        Sheet sheet=new Sheet(title);
        sheet.explain(description);
        if(cancel!=null)sheet.setOnCancelListener(d->cancel.run());
        add(sheet.body,button(action,true,v->{sheet.dismiss();accept.run();}),0);
        add(sheet.body,button("Cancel",false,v->sheet.cancel()),0);
        sheet.present();
    }

    TextView notice;
    void message(String s){
        if(isFinishing()||isDestroyed())return;
        FrameLayout root=findViewById(android.R.id.content);
        if(notice!=null)root.removeView(notice);
        TextView banner=text(s,14,true);
        notice=banner;
        banner.setPadding(dp(18),dp(14),dp(18),dp(14));
        banner.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        lens(banner,dark?0xf0192840:0xf0f8f9fc,20);
        FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM);
        pos.setMargins(dp(16),0,dp(16),dp(52));
        root.addView(banner,pos);
        banner.setOnClickListener(v->root.removeView(banner));
        banner.postDelayed(()->root.removeView(banner),5000);
    }
    @Override protected void onDestroy(){worker.shutdown();super.onDestroy();}
}
