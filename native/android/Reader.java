package io.github.hannsraaz.notepilot;

import android.content.Intent;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.os.*;
import android.view.*;
import android.widget.*;
import java.io.*;

public class Reader extends Screen {
    PdfRenderer document;
    File file;
    ImageView image;
    ScrollView scroll;
    HorizontalScrollView pan;
    Button prev,next,export,zoom;
    TextView label;
    int page;
    boolean enlarged;
    void enabled(boolean ready){
        prev.setEnabled(ready&&page>0);
        next.setEnabled(ready&&page+1<document.getPageCount());
        export.setEnabled(ready);zoom.setEnabled(ready);
    }
    void render(){
        enabled(false);
        int width=Math.max(1,pan.getWidth());
        worker.execute(()->{
            try(PdfRenderer.Page sheet=document.openPage(page)){
                double scale=Math.min((enlarged?2.0:1.0)*width/sheet.getWidth(),3500.0/Math.max(sheet.getHeight(),sheet.getWidth()));
                Bitmap bmp=Bitmap.createBitmap(Math.max(1,(int)(sheet.getWidth()*scale)),Math.max(1,(int)(sheet.getHeight()*scale)),Bitmap.Config.ARGB_8888);
                bmp.eraseColor(Color.WHITE);
                sheet.render(bmp,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                int total=document.getPageCount();
                runOnUiThread(()->{
                    if(isDestroyed())return;
                    image.setImageBitmap(bmp);
                    image.setLayoutParams(new FrameLayout.LayoutParams(bmp.getWidth(),bmp.getHeight()));
                    image.setContentDescription("PDF page "+(page+1));
                    label.setText((page+1)+" / "+total);
                    zoom.setText(enlarged?"Fit":"2×");
                    scroll.scrollTo(0,0);pan.scrollTo(0,0);
                    enabled(true);
                });
            }catch(Exception e){failure();}
        });
    }
    void failure(){
        runOnUiThread(()->{message("Couldn’t read this PDF. Check the connection or file permissions.");finish();});
    }
    @Override public void onCreate(Bundle data){
        super.onCreate(data);
        if(data!=null){page=data.getInt("page");enlarged=data.getBoolean("zoom");}
        LinearLayout root=screen(), header=stack(false), bar=stack(false);
        add(root,header,0);
        add(header,button("Back",false,v->finish()),0);
        TextView title=text(getIntent().getStringExtra("title"),15,true);
        title.setMaxLines(2);add(header,title,1);
        export=button("Export",true,v->startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE).setType("application/pdf").putExtra(Intent.EXTRA_TITLE,"NotePilot.pdf"),1));
        add(header,export,0);
        scroll=new ScrollView(this);pan=new HorizontalScrollView(this);image=new ImageView(this);
        pan.addView(image);scroll.addView(pan);add(root,scroll,1);
        add(root,bar,0);
        prev=button("Prev",false,v->{page--;render();});
        next=button("Next",false,v->{page++;render();});
        zoom=button("2×",false,v->{enlarged=!enlarged;render();});
        label=text("Opening…",14,true);label.setGravity(Gravity.CENTER);
        add(bar,prev,0);add(bar,label,1);add(bar,zoom,0);add(bar,next,0);
        enabled(false);
        worker.execute(()->{
            try{
                file=Library.pdf(this,getIntent().getStringExtra("url"));
                document=new PdfRenderer(ParcelFileDescriptor.open(file,ParcelFileDescriptor.MODE_READ_ONLY));
                pan.post(()->{if(!isDestroyed())render();});
            }catch(Exception e){failure();}
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(result==RESULT_OK&&request==1&&data!=null)worker.execute(()->{
            try(InputStream in=new FileInputStream(file);OutputStream out=getContentResolver().openOutputStream(data.getData(),"wt")){
                Library.copy(in,out,104857600);
                }catch(Exception e){runOnUiThread(()->message("Export failed"));return;}
            runOnUiThread(()->message("PDF exported"));
            String id=getIntent().getStringExtra("id");
            if(id!=null&&!id.isEmpty())try{
                Account.api(this,"POST","/api/notes/"+android.net.Uri.encode(id)+"/download",null,false);
            }catch(Exception ignored){}
        });
    }
    @Override protected void onSaveInstanceState(Bundle b){
        super.onSaveInstanceState(b);b.putInt("page",page);b.putBoolean("zoom",enlarged);
    }
    @Override protected void onDestroy(){
        worker.execute(()->{if(document!=null)document.close();});
        super.onDestroy();
    }
}
