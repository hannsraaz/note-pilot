package io.github.hannsraaz.notepilot;

import android.content.Context;
import android.util.AtomicFile;
import java.io.*;
import java.net.*;
import java.util.regex.*;
import org.json.*;

final class Library {
    static final String API="https://note-pilot-api.hannsraaz.workers.dev/api/notes?paginated=true&limit=100";
    static final Pattern DRIVE=Pattern.compile("[?&]id=([A-Za-z0-9_-]{10,150})(?:&|$)");
    static final Pattern CLOUD=Pattern.compile("/api/files/([A-Za-z0-9_-]{8,80})(?:\\?|$)");
    static void copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buffer=new byte[32768];
        int count;
        while((count=in.read(buffer))!=-1){
            limit-=count;
            if(limit<0)throw new IOException("File too large");
            out.write(buffer,0,count);
        }
    }
    static void download(String url,OutputStream out,long limit) throws IOException {
        HttpURLConnection conn=(HttpURLConnection)new URL(url).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(30000);
        try(InputStream in=conn.getInputStream()){copy(in,out,limit);}
        finally{conn.disconnect();}
    }
    static AtomicFile cache(Context c){return new AtomicFile(new File(c.getFilesDir(),"catalog.json"));}
    static JSONArray load(Context c) throws Exception {
        return new JSONArray(new String(cache(c).readFully(),"UTF-8"));
    }
    static JSONArray refresh(Context c) throws Exception {
        JSONArray notes=new JSONArray();
        String cursor="";
        do {
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            download(API+"&cursor="+URLEncoder.encode(cursor,"UTF-8"),data,16000000);
            JSONObject page=new JSONObject(data.toString("UTF-8"));
            JSONArray batch=page.getJSONArray("notes");
            for(int i=0;i<batch.length();i++){
                JSONObject original=batch.getJSONObject(i), n=new JSONObject();
                for(String key:new String[]{"id","uploaderName","title","description","category","subject","semester","branches","downloadUrl","createdAt","tags","searchText","likeCount","downloadCount","bookmarkCount","commentCount"})
                    n.put(key,original.opt(key));
                notes.put(n);
            }
            cursor=page.optBoolean("hasMore")?page.getString("nextCursor"):"";
        }while(!cursor.isEmpty());
        AtomicFile file=cache(c);
        FileOutputStream out=file.startWrite();
        try{
            out.write(notes.toString().getBytes("UTF-8"));
            file.finishWrite(out);
        }catch(IOException e){file.failWrite(out);throw e;}
        return notes;
    }
    static File pdf(Context c,String url) throws IOException {
        String id, sourceUrl;
        Matcher cf=CLOUD.matcher(url==null?"":url);
        if(cf.find()){
            id=cf.group(1);
            sourceUrl=Account.API_BASE+"/api/files/"+id;
        }else{
            Matcher match=DRIVE.matcher(url==null?"":url);
            if(!match.find())throw new IOException("Missing Drive file");
            id=match.group(1);
            sourceUrl="https://drive.usercontent.google.com/download?export=download&confirm=t&id="+id;
        }
        File file=new File(c.getFilesDir(),id+".pdf");
        if(file.exists())return file;
        File temp=File.createTempFile("reading",".part",c.getFilesDir());
        try{
            try(FileOutputStream out=new FileOutputStream(temp)){
                download(sourceUrl,out,104857600);
            }
            try(FileInputStream in=new FileInputStream(temp)){
                for(byte b:"%PDF-".getBytes("US-ASCII"))if(in.read()!=b)throw new IOException("Invalid PDF");
            }
            if(!temp.renameTo(file))throw new IOException("Storage unavailable");
            return file;
        }finally{temp.delete();}
    }
}
