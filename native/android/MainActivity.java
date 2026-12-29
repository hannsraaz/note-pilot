package io.github.hannsraaz.notepilot;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.os.Bundle;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

public class MainActivity extends Screen {
    JSONArray catalog=new JSONArray();
    final ArrayList<JSONObject> results=new ArrayList<>();
    String branch="All branches",semester="All semesters",subject="All subjects",category="All categories",state="Loading";
    Button semesters,subjects,categories,refresh,saved;
    EditText search;
    TextView status;
    TextView[] counts=new TextView[8];
    SharedPreferences bookmarks;
    boolean onlySaved;
    ListView list;
    LinearLayout recent;
    final BaseAdapter adapter=new BaseAdapter(){
        public int getCount(){return results.size();}
        public Object getItem(int i){return results.get(i);}
        public long getItemId(int i){return i;}
        public View getView(int i,View old,ViewGroup parent){
            Card card=old==null?new Card():(Card)old;
            card.bind(results.get(i));return card;
        }
    };
    class Card extends LinearLayout {
        JSONObject note;
        TextView tag,term,title,description,topic,author;
        Card(){
            super(MainActivity.this);
            setOrientation(VERTICAL);lens(this,pane,22);
            setPadding(dp(15),dp(14),dp(15),dp(16));
            LinearLayout badges=stack(false),actions=stack(false);
            add(this,badges,0);
            tag=text("",13,false);term=text("",13,false);
            tag.setBackgroundColor(0x547ba88f);term.setBackgroundColor(0x80a8c5e6);
            for(TextView t:new TextView[]{tag,term})t.setPadding(dp(8),dp(5),dp(8),dp(5));
            add(badges,tag,0);add(badges,new Space(getContext()),1);add(badges,term,0);
            title=text("",18,true);title.setPadding(0,dp(10),0,0);add(this,title,0);
            description=text("",14,false);description.setMaxLines(3);description.setEllipsize(TextUtils.TruncateAt.END);
            description.setTextColor(muted);add(this,description,0);
            topic=text("",14,false);topic.setTextColor(muted);topic.setPadding(0,dp(10),0,dp(10));add(this,topic,0);
            author=text("",14,true);author.setPadding(0,0,0,dp(15));add(this,author,0);
            add(actions,button("Note details",false,v->details(note)),0);
            add(actions,link("Open PDF",v->read(note)),0);add(this,actions,0);
            setOnClickListener(v->details(note));
        }
        void bind(JSONObject n){
            note=n;tag.setText(n.optString("category"));term.setText(n.optString("semester"));
            title.setText(n.optString("title"));description.setText(n.optString("description"));
            topic.setText(n.optString("subject"));author.setText(n.optString("uploaderName")+(marked(n)?"   ·   Saved":""));
        }
    }
    boolean marked(JSONObject n){return bookmarks.getBoolean(n.optString("id"),false);}
    boolean inBranch(JSONObject n){
        return branch.equals("All branches")||n.optString("branches").contains("\""+branch+"\"");
    }
    boolean matches(JSONObject n){
        return (semester.equals("All semesters")||semester.equals(n.optString("semester")))&&inBranch(n);
    }
    void filter(){
        semesters.setText(semester);subjects.setText(subject);categories.setText(category);
        saved.setText(onlySaved?"Show all":"Saved");
        String term=search.getText().toString().trim().toLowerCase(Locale.ROOT);
        results.clear();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(!matches(n)||(onlySaved&&!marked(n))||(!subject.equals("All subjects")&&!n.optString("subject").equals(subject)))continue;
            if(!category.equals("All categories")&&!category.equals(n.optString("category")))continue;
            String content=n.optString("title")+" "+n.optString("subject")+" "+n.optString("description")+" "+n.optString("category");
            if(content.toLowerCase(Locale.ROOT).contains(term))results.add(n);
        }
        adapter.notifyDataSetChanged();
        status.setText(state+" · "+(results.isEmpty()?"No notes":quantity(results.size())));
    }
    String quantity(int n){return n+(n==1?" note":" notes");}
    void read(JSONObject n){
        startActivity(new Intent(this,Reader.class).putExtra("url",n.optString("downloadUrl")).putExtra("title",n.optString("title")));
    }
    void details(JSONObject n){
        Sheet popup=new Sheet("Note details");
        LinearLayout box=popup.body;
        add(box,text(n.optString("subject")+" · "+n.optString("semester"),14,false),0);
        add(box,text(n.optString("title"),21,true),0);
        add(box,text(n.optString("description"),15,false),0);
        add(box,button("Open PDF",true,v->{popup.dismiss();read(n);}),0);
        add(box,button(marked(n)?"Remove from saved":"Save note",false,v->{
            String noteId=n.optString("id");
            final boolean add=!marked(n);
            final SharedPreferences target=bookmarks;
            if(Account.isSignedIn(this))worker.execute(()->{
                try{
                    String route="/api/notes/"+java.net.URLEncoder.encode(noteId,"UTF-8");
                    JSONObject result=Account.api(this,"GET",route+"/engagement",null,true);
                    if(result.getBoolean("saved")!=add)result=Account.api(this,"POST",route+"/save",new JSONObject(),true);
                    target.edit().putBoolean(noteId,result.getBoolean("saved")).apply();
                    runOnUiThread(this::filter);
                }catch(Exception failure){runOnUiThread(()->message("Could not update saved notes. Please try again."));}
            });
            else target.edit().putBoolean(noteId,add).apply();
            popup.dismiss();filter();
        }),0);
        popup.present();
    }
    void syncBookmarks(){
        String uid=Account.prefs(this).getString("uid","");
        bookmarks=getSharedPreferences(uid.isEmpty()?"saved":"saved-"+uid,MODE_PRIVATE);
        if(uid.isEmpty())return;
        SharedPreferences target=bookmarks;
        worker.execute(()->{
            try{
                String route="/api/users/"+java.net.URLEncoder.encode(uid,"UTF-8")+"/saved?paginated=true&limit=50";
                JSONArray notes=Account.accountPages(this,route).getJSONArray("notes");
                if(!uid.equals(Account.prefs(this).getString("uid","")))return;
                SharedPreferences.Editor edit=target.edit().clear();
                for(int i=0;i<notes.length();i++)edit.putBoolean(notes.getJSONObject(i).getString("id"),true);
                edit.apply();
                runOnUiThread(this::filter);
            }catch(Exception ignored){ /* Keep the device cache when offline. */ }
        });
    }
    void update(boolean initial){
        refresh.setEnabled(false);state="Updating";syncBookmarks();filter();
        worker.execute(()->{
            if(initial)try{
                JSONArray local=Library.load(this);
                runOnUiThread(()->{catalog=local;populate();});
            }catch(Exception ignored){}
            try{
                JSONArray fresh=Library.refresh(this);
                runOnUiThread(()->{catalog=fresh;state="Library";refresh.setEnabled(true);populate();});
            }catch(Exception e){
                runOnUiThread(()->{state="Offline";refresh.setEnabled(true);populate();});
            }
        });
    }
    void populate(){
        filter();
        recent.removeAllViews();
        int[] total=new int[8];
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);if(!inBranch(n))continue;
            for(int j=0;j<8;j++)if(n.optString("semester").equals("Semester "+(j+1)))total[j]++;
            if(recent.getChildCount()>=5)continue;
            LinearLayout row=stack(false),copy=stack(true);
            row.setPadding(dp(7),dp(9),dp(7),dp(9));
            add(row,icon("file",v->details(n)),0);
            TextView title=text(n.optString("title"),15,false);
            title.setMaxLines(2);title.setEllipsize(TextUtils.TruncateAt.END);add(copy,title,0);
            TextView sub=text(n.optString("subject")+"  ·  "+n.optString("semester"),13,false);
            sub.setTextColor(muted);add(copy,sub,0);add(row,copy,1);
            add(row,icon("download",v->read(n)),0);
            row.setOnClickListener(v->details(n));add(recent,row,0);
        }
        if(recent.getChildCount()==0)add(recent,text(state+" · No notes",15,false),0);
        for(int i=0;i<8;i++)counts[i].setText(quantity(total[i]));
    }
    void openAccount(String view){
        startActivityForResult(new Intent(this,Account.class).putExtra("view",view),42);
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==42)update(false);
    }
    Button link(String s,View.OnClickListener click){
        Button b=button(s,false,click);b.setBackground(null);b.setElevation(0);b.setTextColor(accent);
        b.setPadding(dp(6),0,dp(6),0);return b;
    }
    View icon(String name,View.OnClickListener click){
        View v=new Symbol(this,name);v.setContentDescription(name);v.setOnClickListener(click);
        if(name.equals("search")||name.equals("account"))lens(v,pane,22);
        return v;
    }
    TextView heading(String s,int size){
        TextView title=text(s,size,true);title.setTextColor(accent);title.setLetterSpacing(-.04f);return title;
    }
    void go(int index){list.setSelectionFromTop(index,0);}
    void menu(){
        String[] options={"Semesters","Library","Upload","Branch · "+branch,"Saved notes","Refresh",solid?"Use Liquid Glass":"Reduce transparency"};
        choose("NotePilot",options,new String[]{"terms","library","upload","branch","bookmark","refresh","glass"},item->{
            if(item.equals(options[0]))go(1);
            if(item.equals(options[1]))go(2);
            if(item.equals(options[2]))openAccount("upload");
            if(item.equals(options[3]))choose("Branch",new String[]{"All branches","IT","CSE","ME","ECE"},s->{
                branch=s;subject="All subjects";populate();
            });
            if(item.equals(options[4])){onlySaved=true;filter();go(2);}
            if(item.equals(options[5]))update(false);
            if(item.equals(options[6]))change("solid",!solid);
        });
    }
    void change(String key,boolean value){
        getSharedPreferences("ui",MODE_PRIVATE).edit().putBoolean(key,value).apply();recreate();
    }
    void toolbar(LinearLayout root){
        LinearLayout bar=stack(false);lens(bar,pane,24);
        bar.setPadding(dp(8),dp(6),dp(6),dp(6));
        LinearLayout brand=stack(false);
        brand.addView(new Symbol(this,"logo"),dp(24),dp(28));
        TextView name=heading("NotePilot",16);name.setSingleLine(true);name.setAutoSizeTextTypeUniformWithConfiguration(11,16,1,2);
        add(brand,name,1);brand.setOnClickListener(v->go(0));add(bar,brand,1);
        bar.addView(icon("search",v->{go(2);search.post(()->{search.requestFocus();getSystemService(android.view.inputmethod.InputMethodManager.class).showSoftInput(search,0);});}),dp(44),dp(44));
        View theme=icon("theme",this::switchTheme);
        theme.setContentDescription(dark?"Switch to light mode":"Switch to dark mode");
        theme.setOnTouchListener((v,event)->{
            if(event.getActionMasked()==MotionEvent.ACTION_UP){
                touchX=event.getX();touchY=event.getY();
            }else touchX=touchY=-1;
            return false;
        });
        bar.addView(theme,dp(44),dp(44));
        bar.addView(icon("account",v->openAccount("dashboard")),dp(44),dp(44));
        bar.addView(icon("menu",v->menu()),dp(44),dp(44));
        add(root,bar,0);
    }
    LinearLayout section(){
        LinearLayout block=stack(true);block.setPadding(dp(2),0,dp(2),0);
        list.addHeaderView(block,null,true);return block;
    }
    void home(){
        LinearLayout hero=section();
        hero.setPadding(dp(5),dp(25),dp(5),dp(3));
        TextView title=heading("NotePilot\nPDF library",32);title.setLineSpacing(0,.91f);add(hero,title,0);
        TextView intro=text("Find college notes by subject across eight semesters, or share your own PDF.",15,false);
        intro.setTextColor(muted);intro.setLineSpacing(dp(4),1);intro.setPadding(0,dp(10),0,dp(16));add(hero,intro,0);
        LinearLayout actions=stack(false);
        Button upload=button("Upload notes",false,v->openAccount("upload"));lens(upload,0x35d88568,23);
        add(actions,upload,0);add(actions,button("Browse notes",true,v->go(2)),0);add(hero,actions,0);
        LinearLayout block=section(),line=stack(false);
        add(line,heading("Browse by semester",21),1);
        add(line,link("All semesters ›",v->selectSemester("All semesters")),0);
        line.setPadding(0,0,0,dp(12));add(block,line,0);
        int columns=getResources().getConfiguration().screenWidthDp>=700?4:2;
        LinearLayout row=null;
        for(int i=0;i<8;i++){
            if(i%columns==0){row=stack(false);add(block,row,0);}
            String label="Semester "+(i+1);
            LinearLayout tile=stack(true);lens(tile,pane,19);tile.setMinimumHeight(dp(80));
            tile.setPadding(dp(13),dp(10),dp(10),dp(10));
            add(tile,text(label,15,false),0);
            counts[i]=text("…",13,false);counts[i].setTextColor(muted);add(tile,counts[i],0);
            tile.setOnClickListener(v->selectSemester(label));add(row,tile,1);
        }
        TextView latest=heading("Recent uploads",22);latest.setPadding(0,dp(14),0,dp(16));add(block,latest,0);
        recent=stack(true);lens(recent,pane,22);add(block,recent,0);
    }
    void selectSemester(String s){
        semester=s;subject="All subjects";category="All categories";onlySaved=false;search.setText("");
        filter();go(2);if(!s.equals("All semesters"))pickSubject();
    }
    void pickSubject(){
        TreeSet<String> options=new TreeSet<>();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(matches(n))options.add(n.optString("subject"));
        }
        ArrayList<String> names=new ArrayList<>(options);names.add(0,"All subjects");
        choose("Subject",names.toArray(new String[0]),s->{subject=s;filter();});
    }
    void library(){
        LinearLayout block=section(),form=stack(true),tools=stack(false);
        TextView title=heading("Note library",22);title.setPadding(0,dp(18),0,dp(18));add(block,title,0);
        lens(form,pane,23);form.setPadding(dp(8),dp(8),dp(8),dp(8));
        search=new EditText(this);search.setSingleLine(true);search.setHint("Search by title or subject...");
        search.setTextSize(16);search.setTextColor(ink);search.setHintTextColor(muted);lens(search,inset,22);
        search.setPadding(dp(16),dp(10),dp(16),dp(10));search.setMinimumHeight(dp(44));add(form,search,0);
        semesters=button(semester,false,v->{
            String[] options=new String[9];options[0]="All semesters";
            for(int i=1;i<=8;i++)options[i]="Semester "+i;
            choose("Semester",options,this::selectSemester);
        });
        subjects=button(subject,false,v->pickSubject());
        categories=button(category,false,v->choose("Category",new String[]{"All categories","Lecture Notes","Exam Prep","Lab Manual","Assignment Guide","Reference","Project Notes"},s->{category=s;filter();}));
        for(Button b:new Button[]{semesters,subjects,categories}){
            b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);b.setSingleLine(true);b.setEllipsize(TextUtils.TruncateAt.END);add(form,b,0);
        }
        add(form,button("Search",true,v->{filter();if(!results.isEmpty()){search.clearFocus();getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(search.getWindowToken(),0);go(3);}}),0);
        add(block,form,0);
        status=text("",13,false);add(tools,status,1);
        saved=link("Saved",v->{onlySaved=!onlySaved;filter();});
        refresh=link("Refresh",v->update(false));add(tools,saved,0);add(tools,refresh,0);add(block,tools,0);
        search.setOnFocusChangeListener((v,focus)->{if(focus)list.post(()->go(2));});
        search.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){filter();if(search.hasFocus())go(2);}
            public void afterTextChanged(Editable e){}
        });
    }
    void invalidateLenses(View v){
        if(v.getBackground() instanceof Glass)v.invalidate();
        if(v instanceof ViewGroup){
            ViewGroup group=(ViewGroup)v;
            for(int i=0;i<group.getChildCount();i++)invalidateLenses(group.getChildAt(i));
        }
    }
    @Override public void onCreate(Bundle data){
        super.onCreate(data);
        bookmarks=getSharedPreferences("saved",MODE_PRIVATE);
        buildLibrary();
        if(data!=null){
            branch=data.getString("branch");semester=data.getString("semester");subject=data.getString("subject");category=data.getString("category");
            onlySaved=data.getBoolean("saved");search.setText(data.getString("query"));
            list.setSelectionFromTop(data.getInt("first"),data.getInt("offset"));
        }
        update(true);
    }
    void buildLibrary(){
        LinearLayout root=screen();toolbar(root);
        list=new ListView(this);list.setItemsCanFocus(true);list.setDivider(null);list.setDividerHeight(dp(8));
        list.setPadding(dp(2),0,dp(2),dp(12));list.setClipToPadding(false);list.setVerticalScrollBarEnabled(false);
        home();library();list.setAdapter(adapter);
        list.setTranscriptMode(AbsListView.TRANSCRIPT_MODE_DISABLED);
        list.setOnScrollListener(new AbsListView.OnScrollListener(){
            public void onScrollStateChanged(AbsListView v,int state){}
            public void onScroll(AbsListView v,int start,int visible,int total){invalidateLenses(v);}
        });
        add(root,list,1);
    }

    boolean switching;
    float touchX=-1,touchY=-1;
    void switchTheme(View button){
        if(switching)return;
        switching=true;
        FrameLayout host=findViewById(android.R.id.content);
        int[] pos=new int[2],base=new int[2];
        button.getLocationInWindow(pos);host.getLocationInWindow(base);
        float x=pos[0]-base[0]+(touchX<0?button.getWidth()/2f:touchX);
        float y=pos[1]-base[1]+(touchY<0?button.getHeight()/2f:touchY);
        touchX=touchY=-1;
        InkReveal reveal=InkReveal.capture(host,x,y);
        int first=list.getFirstVisiblePosition(), offset=list.getChildCount()==0?0:list.getChildAt(0).getTop();
        String query=search.getText().toString();
        boolean enabled=refresh.isEnabled();
        list.setAdapter(null);
        getSharedPreferences("ui",MODE_PRIVATE).edit().putBoolean("dark",!dark).apply();
        applyPalette();
        wall=null;
        buildLibrary();
        refresh.setEnabled(enabled);
        search.setText(query);
        populate();
        list.setSelectionFromTop(first,offset);
        if(reveal==null)switching=false;
        else reveal.start(findViewById(android.R.id.content),()->switching=false);
    }
    @Override protected void onSaveInstanceState(Bundle b){
        super.onSaveInstanceState(b);
        b.putString("branch",branch);b.putString("semester",semester);b.putString("subject",subject);b.putString("category",category);
        b.putBoolean("saved",onlySaved);b.putString("query",search.getText().toString());
        b.putInt("first",list.getFirstVisiblePosition());if(list.getChildCount()>0)b.putInt("offset",list.getChildAt(0).getTop());
    }
}
