package io.github.hannsraaz.notepilot;

import android.net.Uri;
import android.view.View;
import android.widget.*;
import java.util.*;
import java.util.function.Consumer;
import org.json.*;

// One instance per note sheet. A late response must never update a different note.
final class Discussion {
    final MainActivity app;
    final Screen.Sheet sheet;
    final JSONObject note;
    final String id, path, owner;
    final LinearLayout box, rows;
    final Map<String,View> visible=new HashMap<>();
    final Set<String> removed=new HashSet<>();
    final TextView stats, status;
    final Button like, more;
    boolean liked, loaded;
    String cursor="", draft="", requestId="";

    Discussion(MainActivity app,JSONObject note,Screen.Sheet sheet){
        this.app=app;
        this.sheet=sheet;
        this.note=note;
        box=sheet.body;
        id=note.optString("id");
        path="/api/notes/"+Uri.encode(id);
        owner=Account.prefs(app).getString("uid","");
        rows=app.stack(true);
        stats=app.text("",14,false);
        status=app.text("",14,false);
        like=app.button("Like",false,v->reaction());
        more=app.button("Show comments",false,v->load());
    }

    void mount(){
        app.add(box,stats,0);
        app.add(box,status,0);
        updateStats();
        if(!owner.isEmpty()){
            app.add(box,like,0);
            reaction();
        }else sheet.explain("Sign in from your profile to like or comment.");
        app.add(box,app.text("Comments",18,true),0);
        app.add(box,rows,0);
        app.add(box,more,0);
        if(!owner.isEmpty()){
            EditText input=new EditText(app);
            input.setHint("Write a public comment");
            input.setHintTextColor(app.muted);
            input.setTextColor(app.ink);
            input.setTypeface(app.regularFace);
            input.setMaxLines(5);
            app.add(box,input,0);
            app.add(box,app.button("Post comment",false,v->{
                String text=input.getText().toString().trim();
                if(text.isEmpty()){input.setError("Enter a comment");return;}
                if(!text.equals(draft)){draft=text;requestId=UUID.randomUUID().toString();}
                Map<String,String> body=new HashMap<>();
                body.put("text",text);
                body.put("requestId",requestId);
                request(v,"POST","/comments",new JSONObject(body),result->{
                    if(input.getText().toString().trim().equals(text))input.setText("");
                    draft="";
                    append(result,true);
                    status.setText("Comment posted");
                });
            }),0);
        }
        int count=0;
        for(int i=0;i<app.catalog.length()&&count<3;i++){
            JSONObject other=app.catalog.optJSONObject(i);
            if(!app.inBranch(other)||id.equals(other.optString("id"))||
                !note.optString("semester").equals(other.optString("semester")))continue;
            if(count++==0)app.add(box,app.text("Related notes",18,true),0);
            app.add(box,app.link(other.optString("title"),v->{sheet.dismiss();app.details(other);}),0);
        }
    }

    void request(View source,String method,String suffix,JSONObject body,Consumer<JSONObject> done){
        source.setEnabled(false);
        status.setText("Loading…");
        app.worker.execute(()->{
            try{
                if(!owner.equals(Account.prefs(app).getString("uid","")))throw new IllegalStateException();
                JSONObject result=Account.api(app,method,path+suffix,body,!method.equals("GET")||suffix.equals("/engagement"));
                app.runOnUiThread(()->{
                    if(!sheet.isShowing())return;
                    source.setEnabled(true);
                    status.setText("");
                    done.accept(result);
                });
            }catch(Exception failure){
                app.runOnUiThread(()->{
                    source.setEnabled(true);
                    status.setText("Couldn’t confirm this action. Check your connection and try again.");
                    if(source==like&&!loaded)like.setText("Retry loading like");
                });
            }
        });
    }

    void reaction(){
        boolean initial=!loaded;
        request(like,initial?"GET":"POST",initial?"/engagement":"/like",
            initial?null:new JSONObject(Collections.singletonMap("liked",!liked)),result->{
                receive(result);
                loaded=true;
            });
    }

    void load(){
        app.live.watch(id);
        request(more,"GET","/comments?paginated=true&limit=20&cursor="+Uri.encode(cursor),null,result->{
            JSONArray page=result.optJSONArray("comments");
            if(page==null){status.setText("Comments unavailable");return;}
            for(int i=0;i<page.length();i++)append(page.optJSONObject(i),false);
            cursor=result.optString("nextCursor","");
            more.setText("Load more comments");
            more.setVisibility(result.optBoolean("hasMore")?View.VISIBLE:View.GONE);
            if(visible.isEmpty())status.setText("No comments yet");
        });
    }

    void append(JSONObject item,boolean first){
        if(item==null)return;
        String key=item.optString("id");
        if(key.isEmpty()||removed.contains(key)||visible.containsKey(key))return;
        LinearLayout row=app.stack(true);
        app.add(row,app.text(item.optString("userName","Student"),14,true),0);
        app.add(row,app.text(item.optString("text"),15,false),0);
        if(!owner.isEmpty()&&owner.equals(item.optString("userId")))
            app.add(row,app.link("Delete comment",v->{
                Screen.Sheet confirm=app.new Sheet("Delete comment?");
                confirm.explain("This removes your public comment.");
                app.add(confirm.body,app.button("Delete",true,b->{
                    confirm.dismiss();
                    request(v,"DELETE","/comments/"+Uri.encode(key),null,r->remove(key));
                }),0);
                confirm.present();
            }),0);
        visible.put(key,row);
        if(first)rows.addView(row,0);else app.add(rows,row,0);
    }

    void remove(String key){
        removed.add(key);
        View row=visible.remove(key);
        if(row!=null)rows.removeView(row);
    }

    void receive(JSONObject event){
        if(event.has("liked")){
            liked=event.optBoolean("liked");
            like.setText(liked?"Unlike":"Like");
        }
        for(String field:new String[]{"likeCount","bookmarkCount","downloadCount"})
            if(event.has(field))try{note.put(field,event.optInt(field));}catch(JSONException ignored){}
        if(event.has("likeCount")||event.has("downloadCount")||event.has("bookmarkCount"))app.updateCounts(id,event);
        if(event.has("comment")){append(event.optJSONObject("comment"),true);status.setText("");}
        if(event.has("removed"))remove(event.optString("removed"));
        updateStats();
    }

    void updateStats(){
        stats.setText(note.optString("uploaderName","Student")+" · "+note.optString("category")+"\n"+
            note.optInt("likeCount")+" likes · "+note.optInt("bookmarkCount")+" saved · "+
            note.optInt("downloadCount")+" downloads");
    }
}
