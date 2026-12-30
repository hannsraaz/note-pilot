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
    static Typeface regularFace, labelFace, titleFace;
    boolean dark,solid;
    int ink,accent,muted,pane,inset,canvasColor,surface,success,highlight,topicColor,alert,linkColor;
    Bitmap wall;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    @Override public void onCreate(Bundle state){
        super.onCreate(state);
        if(regularFace==null){
            regularFace=Typeface.createFromAsset(getAssets(),"fonts/Poppins-Regular.ttf");
            labelFace=Typeface.createFromAsset(getAssets(),"fonts/Poppins-SemiBold.ttf");
            titleFace=Typeface.createFromAsset(getAssets(),"fonts/Poppins-Bold.ttf");
        }
        applyPalette();
    }
    void applyPalette(){
        dark=getSharedPreferences("ui",MODE_PRIVATE).getBoolean("dark",
            (getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
        solid=getSharedPreferences("ui",MODE_PRIVATE).getBoolean("solid",false);
        canvasColor=dark?Color.BLACK:Color.WHITE;
        surface=dark?0xff1c1c1e:Color.WHITE;
        ink=dark?Color.WHITE:Color.BLACK;
        accent=dark?0xff0091ff:0xff0088ff;
        linkColor=dark?accent:0xff0062b8;
        muted=dark?0xd6ebebf5:0xff3c3c43;
        pane=solid?surface:dark?0x611c1c1e:0x52ffffff;
        inset=dark?0x902c2c2e:0x68f2f2f7;
        success=dark?0xff30d158:0xff34c759;
        highlight=dark?0xffff9f0a:0xffff9500;
        topicColor=dark?0xffbf5af2:0xffaf52de;
        alert=dark?0xffff453a:0xffff3b30;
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
        canvas.drawColor(canvasColor);
        float scale=Math.max((float)w/image.getWidth(),(float)h/image.getHeight());
        float width=image.getWidth()*scale;
        float left=(w-width)*(w>dp(900)?.74f:1);
        Paint p=new Paint(Paint.FILTER_BITMAP_FLAG);
        if(solid)p.setAlpha(24);
        canvas.drawBitmap(image,null,new RectF(left,0,left+width,image.getHeight()*scale),p);
        image.recycle();
        if(!solid){
            Paint fade=new Paint();
            fade.setShader(new LinearGradient(0,0,w,0,new int[]{
                (canvasColor&0xffffff)|0xbb000000,(canvasColor&0xffffff)|0xbb000000,
                (canvasColor&0xffffff)|0x66000000},new float[]{0,.28f,1},Shader.TileMode.CLAMP));
            canvas.drawRect(0,0,w,h,fade);
        }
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
    void readingSurface(View view,int radius){
        android.graphics.drawable.GradientDrawable card=new android.graphics.drawable.GradientDrawable();
        card.setColor(solid?surface:surface&0xe6ffffff);
        card.setCornerRadius(dp(radius));
        view.setBackground(card);
        view.setElevation(dp(2));
    }
    void lens(View v,int color,int radius){
        v.setBackground(new Glass(this,v,color,radius));
        v.setElevation(dp(3));
        if(android.os.Build.VERSION.SDK_INT>=28){
            v.setOutlineAmbientShadowColor(0xff000000);v.setOutlineSpotShadowColor(0xff000000);
        }
    }
    TextView text(String s,int size,boolean bold){
        TextView t=new TextView(this);
        t.setText(s);t.setTextSize(size);t.setTextColor(ink);t.setIncludeFontPadding(false);
        t.setTypeface(bold?titleFace:regularFace);
        t.setLineSpacing(0,1.06f);
        return t;
    }
    Button button(String s,boolean primary,View.OnClickListener click){
        Button b=new Button(this);
        b.setText(s);b.setTextSize(14);b.setAllCaps(false); b.setMinWidth(0); b.setMinimumWidth(0);
        b.setTypeface(labelFace);b.setMinHeight(dp(48));b.setMinimumHeight(dp(48));b.setStateListAnimator(null);
        b.setTextColor(primary?Color.BLACK:ink);
        lens(b,primary?("Delete".equals(s)?alert:accent)&0xeaffffff:inset,22);
        b.setPadding(dp(10),dp(8),dp(10),dp(8));b.setOnClickListener(click);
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
            lens(panel,dark?0xc21c1c1e:0xc7ffffff,28);
            body.setPadding(dp(14),dp(12),dp(14),dp(16));
            LinearLayout header=stack(false);
            header.addView(new Symbol(Screen.this,"logo"),dp(28),dp(30));
            TextView heading=text(title,20,true);
            heading.setPadding(dp(6),0,0,0);
            heading.setTextColor(ink);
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
    void chooseSelected(String title,String[] choices,String current,java.util.function.Consumer<String> select){
        choose(title,choices,null,current,select);
    }
    void choose(String title,String[] choices,String[] symbols,String current,java.util.function.Consumer<String> select){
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
            boolean active=choice.equals(current);
            Button option=button(choice,active,v->{sheet.dismiss();select.accept(choice);});
            option.setSelected(active);
            option.setTypeface(active?labelFace:regularFace);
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
        lens(banner,surface,20);
        FrameLayout.LayoutParams pos=new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM);
        pos.setMargins(dp(16),0,dp(16),dp(52));
        root.addView(banner,pos);
        banner.setOnClickListener(v->root.removeView(banner));
        banner.postDelayed(()->root.removeView(banner),5000);
    }
    @Override protected void onDestroy(){worker.shutdown();super.onDestroy();}
}
