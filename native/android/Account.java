package io.github.hannsraaz.notepilot;

import android.app.*;
import android.content.*;
import android.graphics.Color;
import android.os.Bundle;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.net.*;
import java.util.*;
import org.json.*;

public class Account extends Screen {
    static final String API_BASE = "https://note-pilot-api.hannsraaz.workers.dev";
    static final String[] BRANCHES = {"IT", "CSE", "ECE", "ME"};
    static final String[] CATEGORIES = {"Lecture Notes", "Exam Prep", "Lab Manual", "Assignment Guide", "Reference", "Project Notes"};
    UploadQueue queue;

    LinearLayout content;
    String pendingView = "dashboard";
    boolean busy;
    GoogleLogin google;
    static final int PICK_PDF = 4041;

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("account", MODE_PRIVATE);
    }

    static boolean isSignedIn(Context c) {
        return !prefs(c).getString("token", "").isEmpty();
    }

    static void saveSession(Context c, JSONObject data) {
        SharedPreferences.Editor e = prefs(c).edit();
        if (data == null) {
            e.clear().apply();
            return;
        }
        e.putString("token", data.optString("token", ""));
        e.putString("refreshToken", data.optString("refreshToken", ""));
        JSONObject user = data.optJSONObject("user");
        if (user != null) {
            e.putString("uid", user.optString("uid", ""));
            e.putString("email", user.optString("email", ""));
            e.putString("displayName", user.optString("displayName", "Student"));
        }
        e.apply();
    }

    static String readStream(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        return out.toString("UTF-8");
    }

    static synchronized boolean refreshToken(Context c) {
        String rt = prefs(c).getString("refreshToken", "");
        if (rt.isEmpty()) return false;
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(API_BASE + "/api/auth/refresh").openConnection();
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setDoOutput(true);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(20000);
            byte[] body = new JSONObject().put("refreshToken", rt).toString().getBytes("UTF-8");
            try (OutputStream out = conn.getOutputStream()) { out.write(body); }
            int code = conn.getResponseCode();
            if (code >= 200 && code < 300) {
                JSONObject res = new JSONObject(readStream(conn.getInputStream()));
                if(!rt.equals(prefs(c).getString("refreshToken","")))return false;
                SharedPreferences.Editor e = prefs(c).edit();
                e.putString("token", res.optString("token", ""));
                if (res.has("refreshToken")) e.putString("refreshToken", res.optString("refreshToken", rt));
                e.apply();
                return !res.optString("token", "").isEmpty();
            }
            if (code == 400 || code == 401) saveSession(c, null);
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return false;
    }

    static JSONObject api(Context c, String method, String endpoint, JSONObject body, boolean requiresAuth) throws Exception {
        String owner = prefs(c).getString("uid","");
        String url = API_BASE + (endpoint.startsWith("/") ? endpoint : "/" + endpoint);
        for (int attempt = 0; attempt < 2; attempt++) {
            String token = prefs(c).getString("token", "");
            if (requiresAuth && (token.isEmpty() || !owner.equals(prefs(c).getString("uid","")))) throw new IOException("Please sign in first.");
            HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
            conn.setRequestMethod(method);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("Content-Type", "application/json");
            if (!token.isEmpty()) conn.setRequestProperty("Authorization", "Bearer " + token);
            if (body != null && !"GET".equals(method) && !"HEAD".equals(method)) {
                conn.setDoOutput(true);
                byte[] bytes = body.toString().getBytes("UTF-8");
                try (OutputStream out = conn.getOutputStream()) { out.write(bytes); }
            }
            int code = conn.getResponseCode();
            if (code == 401 && attempt == 0 && !endpoint.startsWith("/api/auth/login")
                    && !endpoint.startsWith("/api/auth/register") && !prefs(c).getString("refreshToken", "").isEmpty()) {
                conn.disconnect();
                if (refreshToken(c)) continue;
                throw new IOException("Session expired. Please sign in again.");
            }
            String text = readStream(code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream());
            conn.disconnect();
            if (code < 200 || code >= 300) {
                String msg = "Request failed (HTTP " + code + ").";
                try {
                    JSONObject err = new JSONObject(text);
                    if (err.has("error")) msg = err.getString("error");
                } catch (Exception ignored) {}
                throw new IOException(msg);
            }
            return text.trim().isEmpty() ? new JSONObject() : new JSONObject(text);
        }
        throw new IOException("Session expired. Please sign in again.");
    }

    Button link(String label, View.OnClickListener click) {
        Button b = button(label, false, click);
        b.setBackground(null);
        b.setElevation(0);
        b.setTextColor("Delete".equals(label)?alert:linkColor);
        b.setPadding(dp(6), 0, dp(6), 0);
        return b;
    }

    TextView heading(String s, int size) {
        TextView t = text(s, size, true);
        t.setTextColor(ink);
        t.setLetterSpacing(-.03f);
        return t;
    }

    TextView label(String s) {
        TextView t = text(s, 13, true);
        t.setPadding(dp(4), dp(10), dp(4), dp(3));
        return t;
    }

    EditText input(String hint, String value, int inputType, boolean multiline) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setText(value == null ? "" : value);
        e.setTextSize(15);
        e.setTextColor(ink);
        e.setHintTextColor(muted);
        e.setSingleLine(!multiline);
        if (multiline) {
            e.setMinLines(3);
            e.setGravity(Gravity.TOP | Gravity.START);
        }
        e.setInputType(inputType);
        e.setTypeface(regularFace);
        e.setPadding(dp(14), dp(10), dp(14), dp(10));
        e.setMinimumHeight(dp(44));
        lens(e, inset, 16);
        return e;
    }

    View notice(String title, String body) {
        LinearLayout box = stack(true);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        lens(box, inset, 16);
        TextView h = text(title, 13, true);
        h.setTextColor(ink);
        TextView b = text(body, 13, false);
        b.setTextColor(muted);
        b.setPadding(0, dp(3), 0, 0);
        add(box, h, 0);
        add(box, b, 0);
        return box;
    }



    void topBar(String title, String rightLabel, View.OnClickListener rightClick) {
        LinearLayout bar = stack(false);
        lens(bar, pane, 22);
        bar.setPadding(dp(8), dp(6), dp(8), dp(6));
        LinearLayout navigation = stack(false);
        add(navigation, button("‹  Back to home", false, v -> {
            if (!busy) { setResult(RESULT_OK); finish(); }
        }), 0);
        add(content, navigation, 0);
        if (rightLabel == null) return;
        TextView t = heading(title, 17);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setGravity(Gravity.CENTER);
        add(bar, t, 1);
        if (rightLabel != null) add(bar, link(rightLabel, rightClick), 0);
        add(content, bar, 0);
    }

    void showAuth(boolean signup) {
        reloadDashboard=null;
        live.stop();
        content.removeAllViews();
        ((ScrollView)content.getParent()).scrollTo(0,0);
        topBar(signup ? "Create account" : "Sign in", null, null);

        LinearLayout card = stack(true);
        readingSurface(card, 22);
        card.setPadding(dp(16), dp(16), dp(16), dp(18));
        add(card, heading(signup ? "Create your account" : "Sign in to NotePilot", 22), 0);
        TextView sub = text(signup ? "Bookmark notes across devices and publish your PDFs." : "Access your dashboard, bookmarks, and uploads.", 14, false);
        sub.setTextColor(muted);
        sub.setPadding(0, dp(4), 0, dp(10));
        add(card, sub, 0);

        LinearLayout tabs = stack(false);
        add(tabs, button("Sign in", !signup, v -> showAuth(false)), 1);
        add(tabs, button("Create account", signup, v -> showAuth(true)), 1);
        add(card, tabs, 0);
        add(card, google.signInButton(), 0);
        add(card, google.windowsButton(), 0);

        EditText name = signup ? input("Full name", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PERSON_NAME, false) : null;
        if (signup) {
            add(card, label("Full name"), 0);
            add(card, name, 0);
        }

        EditText email = input("you@college.edu", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS, false);
        add(card, label("Email"), 0);
        add(card, email, 0);

        EditText password = input("Password", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD, false);
        add(card, label("Password"), 0);
        add(card, password, 0);

        EditText confirm = signup ? input("Confirm password", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD, false) : null;
        if (signup) {
            add(card, label("Confirm password"), 0);
            add(card, confirm, 0);
        }

        TextView status = text("", 13, false);
        status.setTextColor(muted);
        status.setPadding(dp(4), dp(8), dp(4), 0);

        Button submit = button(signup ? "Create account" : "Sign in", true, null);
        submit.setOnClickListener(v -> {
            if (busy) return;
            String mail = email.getText().toString().trim();
            String pass = password.getText().toString();
            String fullName = name != null ? name.getText().toString().trim() : "";
            if (mail.isEmpty() || pass.isEmpty()) {
                status.setText("Enter your email and password.");
                return;
            }
            if (signup && pass.length() < 6) {
                status.setText("Password must be at least 6 characters long.");
                return;
            }
            if (signup && !pass.equals(confirm.getText().toString())) {
                status.setText("Passwords do not match.");
                return;
            }
            busy = true;
            submit.setEnabled(false);
            status.setText(signup ? "Creating your account…" : "Signing in…");
            worker.execute(() -> {
                try {
                    JSONObject payload = new JSONObject().put("email", mail).put("password", pass);
                    if (signup) payload.put("name", fullName);
                    JSONObject res = api(this, "POST", signup ? "/api/auth/register" : "/api/auth/login", payload, false);
                    saveSession(this, res);
                    runOnUiThread(() -> {
                        busy = false;
                        if ("upload".equals(pendingView)) showNoteForm(null);
                        else showDashboard();
                    });
                } catch (Exception e) {
                    runOnUiThread(() -> {
                        busy = false;
                        submit.setEnabled(true);
                        String error=String.valueOf(e.getMessage());
                        status.setText(error.contains("EMAIL_EXISTS")?"This email already has an account. Sign in instead.":
                                error.contains("INVALID_")||error.contains("EMAIL_NOT_FOUND")?"Check your email and password.":
                                "Could not sign in. Check your connection and try again.");
                    });
                }
            });
        });
        add(card, submit, 0);
        add(card, status, 0);

        add(content, card, 0);
    }

    View statCard(String name, TextView value) {
        LinearLayout box = stack(true);
        readingSurface(box, 16);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        value.setTextSize(22);
        value.setTextColor(ink);
        value.setTypeface(titleFace);
        TextView lbl = text(name, 12, false);
        lbl.setTextColor(muted);
        int color="Saved".equals(name)?highlight:"Likes".equals(name)?alert:"Downloads".equals(name)?success:accent;
        View marker=new View(this);
        marker.setBackgroundColor(color);
        box.addView(marker,dp(24),dp(3));
        add(box, value, 0);
        add(box, lbl, 0);
        return box;
    }

    private java.util.function.Consumer<JSONObject> updateStats;
    private Runnable reloadDashboard;
    private boolean removingBookmark;
    private final Live live = new Live(this, change -> {
        if (reloadDashboard!=null && updateStats!=null) updateStats.accept(change);
        if (!removingBookmark && reloadDashboard != null && (change.has("type") || change.has("saved"))) reloadDashboard.run();
    });
    @Override protected void onStart(){super.onStart(); if(reloadDashboard!=null)live.start();}
    @Override protected void onStop(){live.stop();super.onStop();}
    void showDashboard() {
        queue = null;
        content.removeAllViews();
        ((ScrollView)content.getParent()).scrollTo(0,0);
        SharedPreferences p = prefs(this);
        String uid = p.getString("uid", "");
        if (!isSignedIn(this) || uid.isEmpty()) {
            showAuth(false);
            return;
        }
        topBar("Dashboard", "Sign out", v -> {
            saveSession(this, null);
            google.clear();
            showAuth(false);
        });

        LinearLayout profile = stack(true);
        readingSurface(profile, 22);
        profile.setPadding(dp(16), dp(14), dp(16), dp(14));
        add(profile, heading(p.getString("displayName", "Student Dashboard"), 21), 0);
        TextView mail = text(p.getString("email", ""), 14, false);
        mail.setTextColor(muted);
        add(profile, mail, 0);
        LinearLayout actions = stack(false);
        add(actions, button("Upload notes", true, v -> showNoteForm(null)), 1);
        add(actions, button("Refresh", false, v -> showDashboard()), 1);
        add(profile, actions, 0);
        add(profile, google.windowsButton(), 0);
        add(content, profile, 0);

        TextView stUploads = text("…", 22, true);
        TextView stLikes = text("…", 22, true);
        TextView stDownloads = text("…", 22, true);
        TextView stSaved = text("…", 22, true);
        LinearLayout r1 = stack(false), r2 = stack(false);
        add(r1, statCard("Uploads", stUploads), 1);
        add(r1, statCard("Likes", stLikes), 1);
        add(r2, statCard("Downloads", stDownloads), 1);
        add(r2, statCard("Saved", stSaved), 1);
        add(content, r1, 0);
        add(content, r2, 0);

        TextView status = text("Loading your dashboard…", 13, false);
        status.setTextColor(muted);
        status.setPadding(dp(6), dp(4), dp(6), 0);
        add(content, status, 0);

        TextView upTitle = heading("My uploads", 18);
        upTitle.setPadding(dp(4), dp(10), dp(4), dp(4));
        add(content, upTitle, 0);
        LinearLayout uploadsBox = stack(true);
        add(content, uploadsBox, 0);

        TextView svTitle = heading("Saved notes", 18);
        svTitle.setPadding(dp(4), dp(10), dp(4), dp(4));
        add(content, svTitle, 0);
        LinearLayout savedBox = stack(true);
        add(content, savedBox, 0);

        java.util.Map<String,JSONObject> counters=new java.util.HashMap<>();
        updateStats=event -> {
            JSONObject note=counters.get(event.optString("id"));
            if(note==null)return;
            for(String field:new String[]{"likeCount","downloadCount"}){
                if(!event.has(field))continue;
                String version=event.optString("version").replace("Z","");
                if(version.compareTo(note.optString(field+"Version",note.optString("_updateTime")).replace("Z",""))<0)continue;
                TextView label=field.equals("likeCount")?stLikes:stDownloads;
                int delta=event.optInt(field)-note.optInt(field);
                try{
                    label.setText(String.valueOf(Math.max(0,Integer.parseInt(label.getText().toString())+delta)));
                    note.put(field,event.optInt(field)).put(field+"Version",version);
                }catch(Exception ignored){}
            }
        };
        reloadDashboard = () -> worker.execute(() -> {
            try {
                String enc = URLEncoder.encode(uid, "UTF-8");
                JSONObject uploads = accountPages(this,"/api/users/" + enc + "/uploads?paginated=true&summary=true&limit=50");
                JSONObject saved = accountPages(this,"/api/users/" + enc + "/saved?paginated=true&summary=true&limit=50");
                runOnUiThread(() -> {
                    if(!uid.equals(prefs(this).getString("uid","")))return;
                    status.setText("");
                    JSONObject uStats = uploads.optJSONObject("stats");
                    JSONArray uNotes = uploads.optJSONArray("notes");
                    JSONObject sStats = saved.optJSONObject("stats");
                    JSONArray sNotes = saved.optJSONArray("notes");
                    stUploads.setText(String.valueOf(uStats != null ? uStats.optInt("total") : (uNotes != null ? uNotes.length() : 0)));
                    stLikes.setText(String.valueOf(uStats != null ? uStats.optInt("likes") : 0));
                    stDownloads.setText(String.valueOf(uStats != null ? uStats.optInt("downloads") : 0));
                    stSaved.setText(String.valueOf(sStats != null ? sStats.optInt("total") : (sNotes != null ? sNotes.length() : 0)));

                    counters.clear();
                    uploadsBox.removeAllViews();
                    if (uNotes == null || uNotes.length() == 0) {
                        TextView empty = text("No uploads yet. Tap Upload notes to share a PDF.", 13, false);
                        empty.setTextColor(muted);
                        empty.setPadding(dp(6), dp(4), dp(6), dp(4));
                        add(uploadsBox, empty, 0);
                    } else {
                        for (int i = 0; i < uNotes.length(); i++) {
                            JSONObject note = uNotes.optJSONObject(i);
                            counters.put(note.optString("id"),note);
                            add(uploadsBox, noteRow(note, true), 0);
                        }
                    }

                    savedBox.removeAllViews();
                    if (sNotes == null || sNotes.length() == 0) {
                        TextView empty = text("No saved notes yet.", 13, false);
                        empty.setTextColor(muted);
                        empty.setPadding(dp(6), dp(4), dp(6), dp(4));
                        add(savedBox, empty, 0);
                    } else {
                        for (int i = 0; i < sNotes.length(); i++) {
                            JSONObject note = sNotes.optJSONObject(i);
                            add(savedBox, noteRow(note, false), 0);
                        }
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> status.setText(e.getMessage()));
            }
        });
        reloadDashboard.run();
        live.start();
    }

    View noteRow(JSONObject n, boolean owner) {
        LinearLayout card = stack(true);
        readingSurface(card, 18);
        card.setPadding(dp(14), dp(12), dp(14), dp(12));
        add(card, text(n.optString("title", "Untitled"), 16, true), 0);
        TextView meta = text(n.optString("subject") + "  ·  " + n.optString("semester"), 13, false);
        meta.setTextColor(muted);
        add(card, meta, 0);
        LinearLayout row = stack(false);
        add(row, link("Open PDF", v -> startActivity(new Intent(this, Reader.class).putExtra("id",n.optString("id"))
                .putExtra("url", n.optString("downloadUrl"))
                .putExtra("title", n.optString("title")))), 0);
        if (owner) {
            add(row, link("Edit", v -> showNoteForm(n)), 0);
            add(row, link("Delete", v -> confirmDelete(n)), 0);
        } else {
            add(row, link("Unsave", v -> {
                if(removingBookmark)return;
                removingBookmark=true;
                card.setVisibility(View.GONE);
                worker.execute(() -> {
                try {
                    api(this, "POST", "/api/notes/" + URLEncoder.encode(n.optString("id"), "UTF-8") + "/save", new JSONObject().put("saved",false), true);
                    runOnUiThread(() -> { removingBookmark=false; if(reloadDashboard!=null)reloadDashboard.run(); });
                } catch (Exception e) {
                    runOnUiThread(() -> {removingBookmark=false;card.setVisibility(View.VISIBLE); message(e.getMessage());});
                }
                });
            }), 0);
        }
        add(card, row, 0);
        return card;
    }

    void confirmDelete(JSONObject n) {
        confirm("Delete note","Delete \"" + n.optString("title") + "\" from NotePilot?\n\n"+("cloudflare-do".equals(n.optString("storageProvider"))?"The uploaded PDF will also be deleted.":"The original file will remain in Google Drive."),
                "Delete", () -> worker.execute(() -> {
                    try {
                        api(this, "DELETE", "/api/notes/" + URLEncoder.encode(n.optString("id"), "UTF-8"), null, true);
                        runOnUiThread(() -> {
                            message("Note deleted.");
                            showDashboard();
                        });
                    } catch (Exception e) {
                        runOnUiThread(() -> message(e.getMessage()));
                    }
                }),null);
    }

    static JSONObject uploadPdf(Context c, android.net.Uri uri, String displayName, JSONObject note) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = c.getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("Could not open selected PDF.");
            byte[] chunk = new byte[32768];
            int n;
            long total = 0;
            while ((n = in.read(chunk)) != -1) {
                total += n;
                if (total > 25L * 1024L * 1024L) throw new IOException("PDF file exceeds the 25 MB limit.");
                buf.write(chunk, 0, n);
            }
        }
        byte[] bytes = buf.toByteArray();
        if (bytes.length < 5 || bytes[0] != 0x25 || bytes[1] != 0x50 || bytes[2] != 0x44 || bytes[3] != 0x46 || bytes[4] != 0x2D) {
            throw new IOException("Selected file is not a valid PDF.");
        }
        String fileName = (displayName == null || displayName.trim().isEmpty()) ? "note.pdf" : displayName.trim();
        for (int attempt = 0; attempt < 2; attempt++) {
            String token = prefs(c).getString("token", "");
            if (token.isEmpty()) throw new IOException("Please sign in first.");
            HttpURLConnection conn = (HttpURLConnection) new URL(API_BASE + "/api/files").openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "application/pdf");
            conn.setRequestProperty("X-File-Name", URLEncoder.encode(fileName, "UTF-8").replace("+", "%20"));
            String header = android.util.Base64.encodeToString(note.toString().getBytes("UTF-8"), android.util.Base64.NO_WRAP);
            if(header.length()>16384) throw new IOException("Shorten the note description or tags.");
            conn.setRequestProperty("X-Note",header);
            conn.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = conn.getOutputStream()) { out.write(bytes); }
            int code = conn.getResponseCode();
            if (code == 401 && attempt == 0 && !prefs(c).getString("refreshToken", "").isEmpty()) {
                conn.disconnect();
                if (refreshToken(c)) continue;
                throw new IOException("Session expired. Please sign in again.");
            }
            String text = readStream(code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream());
            conn.disconnect();
            if (code < 200 || code >= 300) {
                String msg = "PDF upload failed (HTTP " + code + ").";
                try {
                    JSONObject err = new JSONObject(text);
                    if (err.has("error")) msg = err.getString("error");
                } catch (Exception ignored) {}
                throw new IOException(msg);
            }
            return new JSONObject(text);
        }
        throw new IOException("Session expired. Please sign in again.");
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICK_PDF && resultCode == RESULT_OK && data != null && queue != null) {
            queue.picked(data);
        }
    }

    static JSONObject accountPages(Context context,String path) throws Exception {
        JSONObject page = api(context,"GET",path,null,true);
        JSONObject first = page;
        JSONArray notes = first.getJSONArray("notes");
        while(page.optBoolean("hasMore")){
            page = api(context,"GET",path+"&cursor="+URLEncoder.encode(page.getString("nextCursor"),"UTF-8"),null,true);
            JSONArray batch = page.getJSONArray("notes");
            for(int i=0;i<batch.length();i++) notes.put(batch.getJSONObject(i));
        }
        return first;
    }

    void showNoteForm(JSONObject existing) {
        reloadDashboard=null;
        live.stop();
        boolean isEdit = existing != null;
        content.removeAllViews();
        ((ScrollView)content.getParent()).scrollTo(0,0);
        topBar(isEdit ? "Edit note" : "Upload notes", "Dashboard", v -> { if (!busy) showDashboard(); });
        Button submit = button(isEdit ? "Save changes" : "Publish notes", true, null);
        queue = isEdit ? null : new UploadQueue(this, submit);

        LinearLayout card = stack(true);
        readingSurface(card, 22);
        card.setPadding(dp(16), dp(14), dp(16), dp(18));

        final String[] selectedSem = {isEdit && !existing.optString("semester").isEmpty() ? existing.optString("semester") : "Semester 1"};
        final String[] selectedCat = {isEdit && !existing.optString("category").isEmpty() ? existing.optString("category") : CATEGORIES[0]};

        EditText title = input("Note title", isEdit ? existing.optString("title") : "", InputType.TYPE_CLASS_TEXT, false);
        if (isEdit) {
            add(card, label("Title *"), 0);
            add(card, title, 0);
        } else {
            add(card, heading("Note details", 18), 0);
        }

        EditText subject = input("Subject name", isEdit ? existing.optString("subject") : "", InputType.TYPE_CLASS_TEXT, false);
        add(card, label("Subject *"), 0);
        add(card, subject, 0);

        Button semBtn = button(selectedSem[0], false, null);
        semBtn.setOnClickListener(v -> {
            String[] opts = new String[8];
            for (int i = 0; i < 8; i++) opts[i] = "Semester " + (i + 1);
            chooseSelected("Semester", opts, selectedSem[0], s -> { selectedSem[0] = s; semBtn.setText(s); });
        });
        Button catBtn = button(selectedCat[0], false, null);
        catBtn.setOnClickListener(v -> chooseSelected("Category", CATEGORIES, selectedCat[0], s -> { selectedCat[0] = s; catBtn.setText(s); }));
        add(card, label("Semester & Category"), 0);
        LinearLayout pickers = stack(false);
        add(pickers, semBtn, 1);
        add(pickers, catBtn, 1);
        add(card, pickers, 0);

        add(card, label("Branches *"), 0);
        JSONArray existingBranches = isEdit ? existing.optJSONArray("branches") : null;
        HashSet<String> branchSet = new HashSet<>();
        if (existingBranches != null) {
            for (int i = 0; i < existingBranches.length(); i++) branchSet.add(existingBranches.optString(i));
        } else {
            String selected = getSharedPreferences("ui", MODE_PRIVATE).getString("branch", "All branches");
            branchSet.add(isEdit || "All branches".equals(selected) ? "IT" : selected);
        }
        LinearLayout branchRow = stack(false);
        CheckBox[] branchChecks = new CheckBox[BRANCHES.length];
        for (int i = 0; i < BRANCHES.length; i++) {
            CheckBox cb = new CheckBox(this);
            cb.setTypeface(regularFace);
            cb.setText(BRANCHES[i]);
            cb.setTextColor(ink);
            cb.setButtonTintList(android.content.res.ColorStateList.valueOf(accent));
            cb.setChecked(branchSet.contains(BRANCHES[i]));
            branchChecks[i] = cb;
            add(branchRow, cb, 1);
        }
        add(card, branchRow, 0);

        EditText desc = input("Short description", isEdit ? existing.optString("description") : "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE, true);
        add(card, label("Description"), 0);
        add(card, desc, 0);

        ArrayList<String> initialTags = new ArrayList<>();
        JSONArray storedTags = isEdit ? existing.optJSONArray("tags") : null;
        if (storedTags != null) for (int i=0;i<storedTags.length();i++) initialTags.add(storedTags.optString(i));
        EditText tags = input("unit-1, exam, notes", TextUtils.join(", ",initialTags), InputType.TYPE_CLASS_TEXT, false);
        add(card, label("Tags (comma separated)"), 0);
        add(card, tags, 0);

        if (!isEdit) add(card, notice("Public PDFs",
                "Anyone with the link can read and download your PDFs. Only share material you have permission to publish."), 0);

        TextView status = text("", 13, false);
        status.setTextColor(muted);
        status.setPadding(dp(4), dp(8), dp(4), 0);

        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        submit.setOnClickListener(v -> {
            if (busy) return;
            String t = title.getText().toString().trim();
            String s = subject.getText().toString().trim();
            JSONArray br = new JSONArray();
            for (CheckBox cb : branchChecks) if (cb.isChecked()) br.put(cb.getText().toString());
            if (!isEdit && !queue.ready(status)) return;
            if (isEdit && t.isEmpty()) { status.setText("Enter a title."); return; }
            if (s.isEmpty()) { status.setText("Enter a subject."); return; }
            if (br.length() == 0) { status.setText("Select at least one branch."); return; }
            JSONArray tg = new JSONArray();
            for (String part : tags.getText().toString().split(",")) {
                String clean = part.trim();
                if (!clean.isEmpty()) tg.put(clean);
            }
            try {
                JSONObject note = new JSONObject().put("subject", s).put("branches", br)
                        .put("semester", selectedSem[0]).put("category", selectedCat[0])
                        .put("description", desc.getText().toString().trim()).put("tags", tg);
                if (!isEdit) {
                    queue.publish(note, status);
                    return;
                }
                note.put("title", t);
                busy = true;
                submit.setEnabled(false);
                status.setText("Saving changes…");
                worker.execute(() -> {
                    try {
                        api(this, "PUT", "/api/notes/" + URLEncoder.encode(existing.optString("id"), "UTF-8"), note, true);
                        runOnUiThread(() -> {
                            busy = false;
                            message("Note updated.");
                            showDashboard();
                        });
                    } catch (Exception e) {
                        runOnUiThread(() -> {
                            busy = false;
                            submit.setEnabled(true);
                            status.setText(e.getMessage());
                        });
                    }
                });
            } catch (JSONException e) {
                status.setText("Could not prepare the note. Review its details.");
            }
        });
        add(card, submit, 0);
        add(card, status, 0);
        add(content, card, 0);
    }

    void refreshGlass(View view){
        if(view.getBackground() instanceof Glass)view.invalidate();
        if(view instanceof ViewGroup){
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++)refreshGlass(group.getChildAt(i));
        }
    }

    @Override protected void onDestroy() {
        if (google != null) google.close();
        super.onDestroy();
    }

    @Override public void onCreate(Bundle savedState) {
        super.onCreate(savedState);
        google = new GoogleLogin(this);
        pendingView = getIntent().getStringExtra("view");
        if (pendingView == null) pendingView = "dashboard";
        LinearLayout root = screen();
        ScrollView scroll = new ScrollView(this);
        scroll.setVerticalScrollBarEnabled(false);
        content = stack(true);
        content.setPadding(dp(2), dp(2), dp(2), dp(20));
        scroll.addView(content);
        scroll.setOnScrollChangeListener((v,x,y,oldX,oldY)->refreshGlass(content));
        add(root, scroll, 1);
        if (!isSignedIn(this)) showAuth(false);
        else if ("upload".equals(pendingView)) showNoteForm(null);
        else showDashboard();
    }
}
