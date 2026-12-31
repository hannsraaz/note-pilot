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
    private Runnable refreshDetailBookmark;
    private Discussion discussion;
    ListView list;
    enum Page { HOME, SEMESTERS, LIBRARY }
    Page page=Page.HOME;
    // Use the platform back dispatcher on Android 13+ and Activity on older devices.
    private Runnable removeBackHandler;
    @android.annotation.TargetApi(33)
    private void syncBackHandler(){
        if(page!=Page.HOME && removeBackHandler==null){
            android.window.OnBackInvokedCallback back=()->navigate(Page.HOME);
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,back);
            removeBackHandler=()->getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(back);
        }else if(page==Page.HOME && removeBackHandler!=null){
            removeBackHandler.run();
            removeBackHandler=null;
        }
    }
    LinearLayout ranked,recent,header,homePage,semesterPage,libraryPage;
    TextView branchLabel;
    final BaseAdapter adapter=new BaseAdapter(){
        public int getCount(){return page==Page.LIBRARY?results.size():0;}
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
            setOrientation(VERTICAL);readingSurface(this,22);
            setPadding(dp(15),dp(14),dp(15),dp(16));
            LinearLayout badges=stack(false),actions=stack(false);
            add(this,badges,0);
            tag=text("",13,false);term=text("",13,false);
            tag.setBackgroundColor(inset);tag.setTextColor(topicColor);term.setBackgroundColor(inset);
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
    boolean marked(JSONObject n){
        String id=n.optString("id");
        return pending.getOrDefault(id,bookmarks.getBoolean(id,false));
    }
    boolean inBranch(JSONObject n){
        return branch.equals("All branches")||n.optString("branches").contains("\""+branch+"\"");
    }
    boolean matches(JSONObject n){
        return (semester.equals("All semesters")||semester.equals(n.optString("semester")))&&inBranch(n);
    }
    private SubjectGroups groups;
    private JSONArray groupedCatalog;
    private String groupedSemester, groupedBranch;
    private void updateSubjects(){
        if(groupedCatalog==catalog && semester.equals(groupedSemester) && branch.equals(groupedBranch))return;
        groups=new SubjectGroups();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(matches(n))groups.add(n.optString("subject"));
        }
        groupedCatalog=catalog;
        groupedSemester=semester;
        groupedBranch=branch;
        if(catalog.length()>0)subject=groups.resolve(subject);
    }
    void filter(){
        updateSubjects();
        if(refreshDetailBookmark!=null)refreshDetailBookmark.run();
        semesters.setText(semester);subjects.setText(subject);categories.setText(category);
        saved.setText(onlySaved?"Show all":"Saved");
        String term=search.getText().toString().trim().toLowerCase(Locale.ROOT);
        Set<String> matchingSubjects=groups.matching(term);
        results.clear();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(!matches(n)||(onlySaved&&!marked(n)))continue;
            String name=groups.name(n.optString("subject"));
            if(!SubjectGroups.ALL.equals(subject)&&!name.equals(subject))continue;
            if(!category.equals("All categories")&&!category.equals(n.optString("category")))continue;
            if(term.isEmpty()||matchingSubjects.contains(name)){results.add(n);continue;}
            StringBuilder content=new StringBuilder(n.optString("title")).append(' ').append(n.optString("subject"))
                .append(' ').append(n.optString("description")).append(' ').append(n.optString("category"))
                .append(' ').append(n.optString("semester"));
            JSONArray tags=n.optJSONArray("tags");
            if(tags!=null)for(int j=0;j<tags.length();j++)content.append(' ').append(tags.optString(j));
            content.append(' ').append(n.optString("searchText"));
            if(content.toString().toLowerCase(Locale.ROOT).contains(term))results.add(n);
        }
        adapter.notifyDataSetChanged();
        status.setText((pending.isEmpty()?state:"Saving bookmark…")+" · "+(results.isEmpty()?"No notes":quantity(results.size())));
    }
    String quantity(int n){return n+(n==1?" note":" notes");}
    void read(JSONObject n){
        startActivity(new Intent(this,Reader.class).putExtra("id",n.optString("id")).putExtra("url",n.optString("downloadUrl")).putExtra("title",n.optString("title")));
    }
    void details(JSONObject n){
        Sheet popup=new Sheet("Note details");
        LinearLayout box=popup.body;
        add(box,text(n.optString("subject")+" · "+n.optString("semester"),14,false),0);
        add(box,text(n.optString("title"),21,true),0);
        add(box,text(n.optString("description"),15,false),0);
        JSONArray tags=n.optJSONArray("tags");
        StringBuilder meta=new StringBuilder(n.optString("createdAt").split("T")[0]);
        if(tags!=null)for(int i=0;i<tags.length();i++)meta.append("  #").append(tags.optString(i));
        if(meta.length()>0)add(box,text(meta.toString(),13,false),0);
        add(box,button("Open PDF",true,v->{popup.dismiss();read(n);}),0);
        Button bookmark=button(marked(n)?"Remove from saved":"Save note",false,v->{
            String noteId=n.optString("id");
            final boolean add=!marked(n);
            if(Account.isSignedIn(this)) setBookmark(noteId,add);
            else bookmarks.edit().putBoolean(noteId,add).apply();
            popup.dismiss();filter();
        });
        add(box,bookmark,0);
        Discussion current=new Discussion(this,n,popup);
        discussion=current;
        current.mount();
        Runnable repaint=()->bookmark.setText(marked(n)?"Remove from saved":"Save note");
        refreshDetailBookmark=repaint;
        popup.setOnDismissListener(dialog->{
            if(refreshDetailBookmark==repaint)refreshDetailBookmark=null;
            if(discussion==current){discussion=null;live.watch("");}
        });
        popup.present();
    }
    private final Map<String,Boolean> pending=new HashMap<>();
    private final Map<String,String> versions=new HashMap<>();
    private int markRevision;
    final Live live=new Live(this,event->{
        if(event.has("type")){
            if(refresh.isEnabled())update(false);
            return;
        }
        String id=event.optString("id");
        if(discussion!=null && discussion.id.equals(id))discussion.receive(event);
        else if(event.has("likeCount")||event.has("downloadCount"))updateCounts(id,event);
        if(event.has("saved") && fresh(id,event)){
            markRevision++;
            bookmarks.edit().putBoolean(id,event.optBoolean("saved")).apply();
            filter();
        }
    });
    private boolean fresh(String id,JSONObject change){
        String version=change.optString("version").replace("Z","");
        if(version.compareTo(versions.getOrDefault(id,""))<0)return false;
        versions.put(id,version);
        return true;
    }
    @Override protected void onStart(){super.onStart();live.start();}
    @Override protected void onStop(){live.stop();super.onStop();}
    private void setBookmark(String id,boolean value){
        boolean before=pending.getOrDefault(id,bookmarks.getBoolean(id,false));
        if(before==value)return;
        markRevision++;
        if(pending.put(id,value)==null)sendBookmark(id,value,before,bookmarks);
    }
    private void sendBookmark(String id,boolean value,boolean before,SharedPreferences target){
        String uid=Account.prefs(this).getString("uid","");
        status.setText("Saving bookmark…");
        worker.execute(()->{
            JSONObject response=null;
            try{
                if(!uid.equals(Account.prefs(this).getString("uid","")))return;
                response=Account.api(this,"POST","/api/notes/"+java.net.URLEncoder.encode(id,"UTF-8")+"/save",
                    new JSONObject().put("saved",value),true);
                response.getBoolean("saved");
            }catch(Exception failure){response=null;}
            JSONObject result=response;
            runOnUiThread(()->{
                if(isDestroyed() || target!=bookmarks || !uid.equals(Account.prefs(this).getString("uid","")))return;
                markRevision++;
                Boolean next=pending.remove(id);
                boolean confirmed=result==null?before:result.optBoolean("saved");
                if(next!=null && next!=value){
                    target.edit().putBoolean(id,confirmed).apply();
                    pending.put(id,next);
                    sendBookmark(id,next,confirmed,target);
                    return;
                }
                if(result!=null && fresh(id,result))target.edit().putBoolean(id,confirmed).apply();
                filter();
                if(result==null){message("Could not confirm bookmark. Try again.");syncBookmarks();}
            });
        });
    }
    void syncBookmarks(){
        String uid=Account.prefs(this).getString("uid","");
        SharedPreferences previous=bookmarks;
        bookmarks=getSharedPreferences(uid.isEmpty()?"saved":"saved-"+uid,MODE_PRIVATE);
        if(previous!=bookmarks){
            pending.clear();
            versions.clear();
            filter();
        }
        final int revision=++markRevision;
        if(uid.isEmpty() || !pending.isEmpty())return;
        SharedPreferences target=bookmarks;
        worker.execute(()->{
            try{
                String route="/api/users/"+java.net.URLEncoder.encode(uid,"UTF-8")+"/saved?paginated=true&limit=50&idsOnly=true";
                JSONArray notes=Account.accountPages(this,route).getJSONArray("notes");
                if(!uid.equals(Account.prefs(this).getString("uid","")))return;
                Set<String> ids=new HashSet<>();
                for(int i=0;i<notes.length();i++)ids.add(notes.getJSONObject(i).getString("id"));
                runOnUiThread(()->{
                if(revision!=markRevision || isDestroyed() || target!=bookmarks)return;
                SharedPreferences.Editor edit=target.edit().clear();
                for(String id:ids)edit.putBoolean(id,true);
                edit.apply();
                filter();
                });
            }catch(Exception ignored){ /* Keep the device cache when offline. */ }
        });
    }
    void update(boolean initial){
        refresh.setEnabled(false);state="Updating";filter();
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
        syncBookmarks();
    }
    void updateCounts(String id,JSONObject change){
        ArrayList<JSONObject> top=new ArrayList<>();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(n.optString("id").equals(id)){
                for(String field:new String[]{"likeCount","downloadCount","bookmarkCount"})
                    if(change.has(field))try{n.put(field,change.optInt(field));}catch(JSONException ignored){}
            }
            if(inBranch(n))top.add(n);
        }
        if(change.has("likeCount")||change.has("downloadCount"))rank(top);
    }
    void populate(){
        filter();
        branchLabel.setText(branch);
        branchLabel.setVisibility(branch.equals("All branches")?View.GONE:View.VISIBLE);
        recent.removeAllViews();
        ArrayList<JSONObject> top=new ArrayList<>();
        int[] total=new int[8];
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);if(!inBranch(n))continue;
            for(int j=0;j<8;j++)if(n.optString("semester").equals("Semester "+(j+1)))total[j]++;
            top.add(n);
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
        rank(top);
        if(recent.getChildCount()==0)add(recent,text(state+" · No notes",15,false),0);
        for(int i=0;i<8;i++)counts[i].setText(quantity(total[i]));
    }
    private void rank(ArrayList<JSONObject> top){
        top.sort(Comparator.<JSONObject>comparingInt(n->n.optInt("likeCount")).reversed()
            .thenComparing(Comparator.<JSONObject>comparingInt(n->n.optInt("downloadCount")).reversed()));
        ranked.removeAllViews();
        for(JSONObject n:top.subList(0,Math.min(5,top.size())))
            add(ranked,link(n.optString("title")+" · "+n.optInt("likeCount")+" likes",v->details(n)),0);
    }
    void openAccount(String view){
        startActivityForResult(new Intent(this,Account.class).putExtra("view",view),42);
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==42){if(result==RESULT_OK)navigate(Page.HOME);syncBookmarks();}
    }
    Button link(String s,View.OnClickListener click){
        Button b=button(s,false,click);b.setBackground(null);b.setElevation(0);b.setTextColor(linkColor);
        b.setPadding(dp(6),0,dp(6),0);return b;
    }
    View icon(String name,View.OnClickListener click){
        View v=new Symbol(this,name);v.setContentDescription(name);v.setOnClickListener(click);
        if(name.equals("search")||name.equals("account"))lens(v,pane,22);
        return v;
    }
    TextView heading(String s,int size){
        TextView title=text(s,size,true);title.setTextColor(ink);title.setLetterSpacing(-.04f);return title;
    }
    static final int BAR_SPACE=62;
    void mountPage(){
        if(android.os.Build.VERSION.SDK_INT>=33)syncBackHandler();
        header.removeAllViews();
        header.addView(page==Page.HOME?homePage:page==Page.SEMESTERS?semesterPage:libraryPage,-1,-2);
    }
    void navigate(Page next){
        if(switching)return;
        if(search.hasFocus()){
            getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(search.getWindowToken(),0);
            search.clearFocus();
        }
        page=next;
        mountPage();
        adapter.notifyDataSetChanged();
        list.setSelectionFromTop(0,0);
    }
    @Override public void onBackPressed(){
        if(page==Page.HOME)super.onBackPressed();
        else navigate(Page.HOME);
    }
    void chooseBranch(){
        String[] codes={"All branches","IT","CSE","ME","ECE"};
        String[] names={"All branches","IT · Information Technology","CSE · Computer Science & Engineering",
            "ME · Mechanical Engineering","ECE · Electronics and Communication Engineering"};
        Sheet popup=new Sheet("Choose a branch");
        for(int i=0;i<codes.length;i++){
            String code=codes[i];
            boolean active=branch.equals(code);
            Button row=button(names[i]+(active?"  ✓":""),false,v->{
                popup.dismiss();
                if(branch.equals(code))return;
                branch=code;
                getSharedPreferences("ui",MODE_PRIVATE).edit().putString("branch",branch).apply();
                subject="All subjects";
                populate();
            });
            row.setSelected(active);
            row.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);
            if(active)row.setTextColor(linkColor);
            add(popup.body,row,0);
        }
        popup.present();
    }
    void menu(){
        String[] options={"Semesters","Library","Upload","Change branch · "+branch,"Saved notes","Refresh",solid?"Use Liquid Glass":"Reduce transparency"};
        choose("NotePilot",options,new String[]{"terms","library","upload","branch","bookmark","refresh","glass"},null,item->{
            if(item.equals(options[0]))navigate(Page.SEMESTERS);
            if(item.equals(options[1]))navigate(Page.LIBRARY);
            if(item.equals(options[2]))openAccount("upload");
            if(item.equals(options[3]))chooseBranch();
            if(item.equals(options[4])){onlySaved=true;filter();navigate(Page.LIBRARY);}
            if(item.equals(options[5]))update(false);
            if(item.equals(options[6]))change("solid",!solid);
        });
    }
    void change(String key,boolean value){
        getSharedPreferences("ui",MODE_PRIVATE).edit().putBoolean(key,value).apply();recreate();
    }
    LinearLayout toolbar(){
        LinearLayout bar=stack(false);lens(bar,pane,24);
        bar.setPadding(dp(8),dp(6),dp(6),dp(6));
        LinearLayout brand=stack(false);
        brand.addView(new Symbol(this,"logo"),dp(24),dp(28));
        TextView name=heading("NotePilot",16);name.setSingleLine(true);name.setAutoSizeTextTypeUniformWithConfiguration(11,16,1,2);
        add(brand,name,1);brand.setOnClickListener(v->navigate(Page.HOME));add(bar,brand,1);
        bar.addView(icon("search",v->{navigate(Page.LIBRARY);search.post(()->{search.requestFocus();getSystemService(android.view.inputmethod.InputMethodManager.class).showSoftInput(search,0);});}),dp(44),dp(44));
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
        return bar;
    }
    LinearLayout section(){
        LinearLayout block=stack(true);
        block.setPadding(dp(3),dp(BAR_SPACE+12),dp(3),dp(5));
        LinearLayout row=stack(false);
        add(row,button("‹  Back to home",false,v->navigate(Page.HOME)),0);
        add(block,row,0);
        return block;
    }
    void home(){
        LinearLayout hero=homePage=stack(true);
        hero.setPadding(dp(5),dp(25+BAR_SPACE),dp(5),dp(3));
        branchLabel=text("",14,true);branchLabel.setTextColor(linkColor);add(hero,branchLabel,0);
        TextView title=heading("NotePilot\nPDF library",32);title.setLineSpacing(0,1.02f);add(hero,title,0);
        TextView intro=text("Find college notes by subject across eight semesters, or share your own PDF.",15,false);
        intro.setTextColor(muted);intro.setLineSpacing(dp(4),1);intro.setPadding(0,dp(10),0,dp(16));add(hero,intro,0);
        LinearLayout actions=stack(false);
        Button upload=button("Upload notes",false,v->openAccount("upload"));
        add(actions,upload,1);add(actions,button("Browse notes",true,v->navigate(Page.LIBRARY)),1);add(hero,actions,0);
        LinearLayout shortcuts=stack(false);
        add(shortcuts,link("Browse by semester ›",v->navigate(Page.SEMESTERS)),0);
        add(hero,shortcuts,0);
        TextView latest=heading("Recent uploads",22);latest.setPadding(0,dp(14),0,dp(16));add(hero,latest,0);
        recent=stack(true);readingSurface(recent,22);add(hero,recent,0);
        TextView top=heading("Top notes by likes",22);
        top.setPadding(0,dp(18),0,dp(12));add(hero,top,0);
        ranked=stack(true);readingSurface(ranked,22);add(hero,ranked,0);
    }
    void semesterScreen(){
        LinearLayout block=semesterPage=section();
        TextView title=heading("Semesters",28);title.setPadding(0,dp(14),0,dp(8));add(block,title,0);
        add(block,text("Select a semester to browse its subjects and notes.",15,false),0);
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
        add(block,link("Browse all notes ›",v->selectSemester("All semesters")),0);
    }
    void selectSemester(String s){
        semester=s;subject="All subjects";category="All categories";onlySaved=false;search.setText("");
        filter();navigate(Page.LIBRARY);if(!s.equals("All semesters"))pickSubject();
    }
    void pickSubject(){
        updateSubjects();
        ArrayList<String> names=groups.choices();
        chooseSelected("Subject",names.toArray(new String[0]),subject,s->{subject=s;filter();});
    }
    void library(){
        LinearLayout block=libraryPage=section(),form=stack(true),tools=stack(false);
        TextView title=heading("Note library",28);title.setPadding(0,dp(18),0,dp(18));add(block,title,0);
        lens(form,pane,23);form.setPadding(dp(8),dp(8),dp(8),dp(8));
        search=new EditText(this);search.setSingleLine(true);search.setHint("Search by title or subject...");
        search.setTypeface(regularFace);search.setTextSize(16);search.setTextColor(ink);search.setHintTextColor(muted);lens(search,inset,22);
        search.setPadding(dp(16),dp(10),dp(16),dp(10));search.setMinimumHeight(dp(44));add(form,search,0);
        semesters=button(semester,false,v->{
            String[] options=new String[9];options[0]="All semesters";
            for(int i=1;i<=8;i++)options[i]="Semester "+i;
            chooseSelected("Semester",options,semester,this::selectSemester);
        });
        subjects=button(subject,false,v->pickSubject());
        categories=button(category,false,v->chooseSelected("Category",new String[]{"All categories","Lecture Notes","Exam Prep","Lab Manual","Assignment Guide","Reference","Project Notes"},category,s->{category=s;filter();}));
        for(Button b:new Button[]{semesters,subjects,categories}){
            b.setGravity(Gravity.START|Gravity.CENTER_VERTICAL);b.setSingleLine(true);b.setEllipsize(TextUtils.TruncateAt.END);add(form,b,0);
        }
        add(form,button("Search",true,v->{filter();if(!results.isEmpty()){search.clearFocus();getSystemService(android.view.inputmethod.InputMethodManager.class).hideSoftInputFromWindow(search.getWindowToken(),0);list.setSelectionFromTop(1,dp(BAR_SPACE));}}),0);
        add(block,form,0);
        status=text("",13,false);add(tools,status,1);
        saved=link("Saved",v->{onlySaved=!onlySaved;filter();});
        refresh=link("Refresh",v->update(false));add(tools,saved,0);add(tools,refresh,0);add(block,tools,0);
        search.setOnFocusChangeListener((v,focus)->{if(focus)list.post(()->list.setSelectionFromTop(0,0));});
        search.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){filter();if(search.hasFocus())list.setSelectionFromTop(0,0);}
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
        branch=getSharedPreferences("ui",MODE_PRIVATE).getString("branch","All branches");
        if(data!=null)page=Page.valueOf(data.getString("page","HOME"));
        buildLibrary();
        if(data!=null){
            branch=data.getString("branch");semester=data.getString("semester");subject=data.getString("subject");category=data.getString("category");
            onlySaved=data.getBoolean("saved");search.setText(data.getString("query"));
            list.setSelectionFromTop(data.getInt("first"),data.getInt("offset"));
        }
        update(true);
    }
    void buildLibrary(){
        LinearLayout root=screen();
        FrameLayout viewport=new FrameLayout(this);
        add(root,viewport,1);
        LinearLayout bar=toolbar();
        list=new ListView(this);list.setItemsCanFocus(true);list.setDivider(null);list.setDividerHeight(dp(8));
        list.setPadding(dp(2),0,dp(2),dp(12));list.setClipToPadding(false);list.setVerticalScrollBarEnabled(false);
        header=stack(true);
        home();semesterScreen();library();mountPage();
        list.addHeaderView(header,null,true);
        list.setAdapter(adapter);
        list.setTranscriptMode(AbsListView.TRANSCRIPT_MODE_DISABLED);
        viewport.addView(list,-1,-1);
        FrameLayout.LayoutParams layout=new FrameLayout.LayoutParams(-1,-2,Gravity.TOP);
        layout.bottomMargin=dp(6);
        viewport.addView(bar,layout);
        list.setOnScrollListener(new NavigationScroll(bar));
    }

    // ListView recycles variable-height rows. Track a common row across frames
    // rather than estimating the offset from the number of visible items.
    final class NavigationScroll implements AbsListView.OnScrollListener {
        final View bar;
        final int threshold=dp(12);
        final android.view.accessibility.AccessibilityManager accessibility=
            getSystemService(android.view.accessibility.AccessibilityManager.class);
        int first=-1,last,firstTop,lastTop,travel;
        boolean hidden;
        NavigationScroll(View bar){
            this.bar=bar;
            bar.getViewTreeObserver().addOnGlobalFocusChangeListener((old,next)->{
                if(bar.hasFocus())show(true);
            });
        }
        public void onScrollStateChanged(AbsListView view,int state){}
        public void onScroll(AbsListView view,int start,int count,int total){
            if(count==0)return;
            int end=start+count-1;
            int top=view.getChildAt(0).getTop();
            int delta=0;
            if(first>=0){
                if(first>=start && first<=end)
                    delta=firstTop-view.getChildAt(first-start).getTop();
                else if(last>=start && last<=end)
                    delta=lastTop-view.getChildAt(last-start).getTop();
                else delta=start>first?threshold:-threshold;
            }
            first=start;last=end;firstTop=top;lastTop=view.getChildAt(count-1).getTop();
            if(delta!=0)invalidateLenses(view);
            if((start==0 && top>=0)||bar.hasFocus()||accessibility.isTouchExplorationEnabled()){
                show(true);
                return;
            }
            travel=hidden?Math.min(0,travel+delta):Math.max(0,travel+delta);
            if(Math.abs(travel)>=threshold)show(hidden);
        }
        void show(boolean visible){
            travel=0;
            if(visible!=hidden)return;
            hidden=!visible;
            float y=visible?0:-bar.getHeight()-dp(6),alpha=visible?1:0;
            bar.animate().cancel();
            bar.setVisibility(View.VISIBLE);
            if(!android.animation.ValueAnimator.areAnimatorsEnabled()){
                bar.setTranslationY(y);
                bar.setAlpha(alpha);
                if(hidden)bar.setVisibility(View.INVISIBLE);
                return;
            }
            bar.animate().translationY(y).alpha(alpha).setDuration(280)
                .setInterpolator(new android.view.animation.PathInterpolator(.22f,.8f,.3f,1f))
                .withEndAction(()->{if(hidden)bar.setVisibility(View.INVISIBLE);}).start();
        }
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
        b.putString("page",page.name());
        b.putString("branch",branch);b.putString("semester",semester);b.putString("subject",subject);b.putString("category",category);
        b.putBoolean("saved",onlySaved);b.putString("query",search.getText().toString());
        b.putInt("first",list.getFirstVisiblePosition());if(list.getChildCount()>0)b.putInt("offset",list.getChildAt(0).getTop());
    }
}
