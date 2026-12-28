package io.github.hannsraaz.notepilot;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.util.*;
import java.util.concurrent.*;
import org.json.*;

abstract class Screen extends Activity {
    static final int BLUE=0xff506b94, INK=0xff1e293b, PALE=0xffedf3fb, WHITE=0xfaffffff;
    final ExecutorService worker=Executors.newSingleThreadExecutor();
    int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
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
        root.setBackgroundColor(0xfff8f9fc);
        ImageView art=new ImageView(this);
        art.setImageResource(R.drawable.study);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        art.setAlpha(.55f);
        root.addView(art,-1,-1);
        LinearLayout body=stack(true);
        body.setPadding(dp(12),dp(8),dp(12),dp(8));
        root.addView(body,-1,-1);
        root.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
        return body;
    }
    void round(View v,int color){
        GradientDrawable d=new GradientDrawable();
        d.setCornerRadius(dp(14)); d.setColor(color);
        v.setBackground(d);
        v.setPadding(dp(12),dp(10),dp(12),dp(10));
    }
    TextView text(String s,int size,boolean bold){
        TextView t=new TextView(this);
        t.setText(s);t.setTextSize(size);t.setTextColor(INK);
        if(bold)t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    Button button(String s,boolean primary,View.OnClickListener click){
        Button b=new Button(this);
        b.setText(s);b.setTextSize(14);b.setAllCaps(false); b.setMinWidth(0); b.setMinimumWidth(0);
        b.setTextColor(primary?Color.WHITE:INK);
        round(b,primary?BLUE:PALE);b.setOnClickListener(click);
        return b;
    }
    void message(String s){Toast.makeText(this,s,Toast.LENGTH_LONG).show();}
    @Override protected void onDestroy(){worker.shutdown();super.onDestroy();}
}

public class MainActivity extends Screen {
    JSONArray catalog=new JSONArray();
    final ArrayList<JSONObject> results=new ArrayList<>();
    String branch="All branches",semester="All semesters",subject="All subjects",state="Loading";
    Button branches,semesters,subjects,refresh,saved;
    EditText search;
    TextView status;
    SharedPreferences bookmarks;
    boolean onlySaved;
    ListView list;
    final BaseAdapter adapter=new BaseAdapter(){
        public int getCount(){return results.size();}
        public Object getItem(int i){return results.get(i);}
        public long getItemId(int i){return i;}
        public View getView(int i,View old,ViewGroup parent){
            LinearLayout row=(LinearLayout)old;
            if(row==null){
                row=stack(true); round(row,WHITE);
                add(row,text("",13,false),0);add(row,text("",17,true),0);add(row,text("",13,false),0);
            }
            JSONObject n=results.get(i);
            TextView meta=(TextView)row.getChildAt(0);
            meta.setTextColor(0xff456189);
            meta.setText(n.optString("semester")+"   ·   "+n.optString("category")+(marked(n)?"   ·   Saved":""));
            ((TextView)row.getChildAt(1)).setText(n.optString("title"));
            ((TextView)row.getChildAt(2)).setText(n.optString("subject"));
            return row;
        }
    };
    boolean marked(JSONObject n){return bookmarks.getBoolean(n.optString("id"),false);}
    void choose(String title,String[] choices,java.util.function.Consumer<String> select){
        new AlertDialog.Builder(this).setTitle(title).setItems(choices,(d,i)->{select.accept(choices[i]);filter();}).show();
    }
    boolean matches(JSONObject n){
        return (semester.equals("All semesters")||semester.equals(n.optString("semester"))) &&
            (branch.equals("All branches")||n.optString("branches").contains("\""+branch+"\""));
    }
    void filter(){
        branches.setText(branch);semesters.setText(semester);subjects.setText(subject);
        saved.setText(onlySaved?"Show all":"Saved");
        String term=search.getText().toString().trim().toLowerCase(Locale.ROOT);
        results.clear();
        for(int i=0;i<catalog.length();i++){
            JSONObject n=catalog.optJSONObject(i);
            if(!matches(n)||(onlySaved&&!marked(n))||(!subject.equals("All subjects")&&!n.optString("subject").equals(subject)))continue;
            String content=n.optString("title")+" "+n.optString("subject")+" "+n.optString("description")+" "+n.optString("category");
            if(content.toLowerCase(Locale.ROOT).contains(term))results.add(n);
        }
        adapter.notifyDataSetChanged();
        list.setSelection(0);
        status.setText(state+"   ·   "+(results.isEmpty()?"No matching notes":results.size()==1?"1 note":results.size()+" notes"));
    }
    void details(JSONObject n){
        new AlertDialog.Builder(this).setTitle(n.optString("title"))
            .setMessage(n.optString("subject")+"\n"+n.optString("semester")+"   ·   "+n.optString("category")+"\n\n"+n.optString("description"))
            .setPositiveButton("Read PDF",(d,i)->startActivity(new Intent(this,Reader.class)
                .putExtra("url",n.optString("downloadUrl")).putExtra("title",n.optString("title"))))
            .setNegativeButton(marked(n)?"Unsave":"Save note",(d,i)->{
                bookmarks.edit().putBoolean(n.optString("id"),!marked(n)).apply();
                int first=list.getFirstVisiblePosition();
                filter();list.setSelection(first);
            }).show();
    }
    void update(boolean initial){
        refresh.setEnabled(false);state="Updating";filter();
        worker.execute(()->{
            if(initial)try{
                JSONArray local=Library.load(this);
                runOnUiThread(()->{catalog=local;filter();});
            }catch(Exception ignored){}
            try{
                JSONArray fresh=Library.refresh(this);
                runOnUiThread(()->{catalog=fresh;state="Library";refresh.setEnabled(true);filter();});
            }catch(Exception e){
                runOnUiThread(()->{state="Offline · Tap Refresh";refresh.setEnabled(true);filter();});
            }
        });
    }
    @Override public void onCreate(Bundle data){
        super.onCreate(data);
        bookmarks=getSharedPreferences("saved",MODE_PRIVATE);
        LinearLayout root=screen(), header=stack(false), filters=stack(false);
        add(root,header,0);
        ImageView logo=new ImageView(this);logo.setImageResource(R.drawable.icon);
        header.addView(logo,dp(36),dp(36));add(header,text("NotePilot",22,true),1);
        saved=button("Saved",false,v->{onlySaved=!onlySaved;filter();});
        refresh=button("Refresh",true,v->update(false));
        add(header,saved,0);add(header,refresh,0);
        search=new EditText(this);search.setSingleLine(true);search.setHint("Search titles or subjects");
        search.setTextSize(16);search.setTextColor(INK);search.setHintTextColor(0xff53647d);round(search,WHITE);
        add(root,search,0);add(root,filters,0);
        branches=button(branch,false,v->choose("Branch",new String[]{"All branches","IT","CSE","ME","ECE"},s->{branch=s;subject="All subjects";}));
        semesters=button(semester,false,v->{
            String[] options=new String[9];options[0]="All semesters";
            for(int i=1;i<=8;i++)options[i]="Semester "+i;
            choose("Semester",options,s->{semester=s;subject="All subjects";});
        });
        add(filters,branches,1);add(filters,semesters,1);
        subjects=button(subject,false,v->{
            TreeSet<String> options=new TreeSet<>();
            for(int i=0;i<catalog.length();i++){
                JSONObject n=catalog.optJSONObject(i);
                if(matches(n))options.add(n.optString("subject"));
            }
            ArrayList<String> names=new ArrayList<>(options);names.add(0,"All subjects");
            choose("Subject",names.toArray(new String[0]),s->subject=s);
        });
        subjects.setSingleLine(true);subjects.setEllipsize(TextUtils.TruncateAt.END);
        add(root,subjects,0);
        status=text("",14,true);add(root,status,0);
        list=new ListView(this);list.setDivider(null);list.setDividerHeight(dp(9));list.setAdapter(adapter);
        list.setOnItemClickListener((p,v,i,id)->details(results.get(i)));
        add(root,list,1);
        search.addTextChangedListener(new TextWatcher(){
            public void beforeTextChanged(CharSequence s,int a,int b,int c){}
            public void onTextChanged(CharSequence s,int a,int b,int c){filter();}
            public void afterTextChanged(Editable e){}
        });
        if(data!=null){
            branch=data.getString("branch");semester=data.getString("semester");subject=data.getString("subject");
            onlySaved=data.getBoolean("saved");search.setText(data.getString("query"));
        }
        update(true);
    }
    @Override protected void onSaveInstanceState(Bundle b){
        super.onSaveInstanceState(b);
        b.putString("branch",branch);b.putString("semester",semester);b.putString("subject",subject);
        b.putBoolean("saved",onlySaved);b.putString("query",search.getText().toString());
    }
}
