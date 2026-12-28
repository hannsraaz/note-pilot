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
import java.util.regex.*;
import org.json.*;

public class Account extends Screen {
    static final String API_BASE = "https://note-pilot-api.hannsraaz.workers.dev";
    static final String[] BRANCHES = {"IT", "CSE", "ECE", "ME"};
    static final String[] CATEGORIES = {"Lecture Notes", "Exam Prep", "Lab Manual", "Assignment Guide", "Reference", "Project Notes"};
    static final Pattern DRIVE_LINK = Pattern.compile("(?:/d/|id=)([A-Za-z0-9_-]{10,150})");

    LinearLayout content;
    String pendingView = "dashboard";
    boolean busy;
    GoogleLogin google;
    static final int PICK_PDF = 4041;
    android.net.Uri pickedPdfUri;
    String pickedPdfName;
    TextView pickedPdfLabel;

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

    static String extractDriveId(String input) {
        if (input == null) return null;
        String trimmed = input.trim();
        Matcher m = DRIVE_LINK.matcher(trimmed);
        if (m.find()) return m.group(1);
        if (trimmed.matches("^[A-Za-z0-9_-]{10,150}$")) return trimmed;
        return null;
    }

    static String readStream(InputStream in) throws IOException {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
        return out.toString("UTF-8");
    }

    static boolean refreshToken(Context c) {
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
        String url = API_BASE + (endpoint.startsWith("/") ? endpoint : "/" + endpoint);
        for (int attempt = 0; attempt < 2; attempt++) {
            String token = prefs(c).getString("token", "");
            if (requiresAuth && token.isEmpty()) throw new IOException("Please sign in first.");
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
        b.setTextColor(accent);
        b.setPadding(dp(6), 0, dp(6), 0);
        return b;
    }

    TextView heading(String s, int size) {
        TextView t = text(s, size, true);
        t.setTextColor(accent);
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
        e.setPadding(dp(14), dp(10), dp(14), dp(10));
        e.setMinimumHeight(dp(44));
        lens(e, inset, 16);
        return e;
    }

    View notice(String title, String body) {
        LinearLayout box = stack(true);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        lens(box, dark ? 0x55223656 : 0x355b759e, 16);
        TextView h = text(title, 13, true);
        h.setTextColor(accent);
        TextView b = text(body, 13, false);
        b.setTextColor(muted);
        b.setPadding(0, dp(3), 0, 0);
        add(box, h, 0);
        add(box, b, 0);
        return box;
    }

    void choose(String title, String[] choices, java.util.function.Consumer<String> select) {
        new AlertDialog.Builder(this, dark ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert)
                .setTitle(title)
                .setItems(choices, (d, i) -> select.accept(choices[i]))
                .show();
    }

    void topBar(String title, String rightLabel, View.OnClickListener rightClick) {
        LinearLayout bar = stack(false);
        lens(bar, pane, 22);
        bar.setPadding(dp(8), dp(6), dp(8), dp(6));
        add(bar, link("← Back", v -> finish()), 0);
        TextView t = heading(title, 17);
        t.setSingleLine(true);
        t.setEllipsize(TextUtils.TruncateAt.END);
        t.setGravity(Gravity.CENTER);
        add(bar, t, 1);
        if (rightLabel != null) add(bar, link(rightLabel, rightClick), 0);
        add(content, bar, 0);
    }

    void showAuth(boolean signup) {
        content.removeAllViews();
        ((ScrollView)content.getParent()).scrollTo(0,0);
        topBar(signup ? "Create account" : "Sign in", null, null);

        LinearLayout card = stack(true);
        lens(card, pane, 22);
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
        lens(box, pane, 16);
        box.setPadding(dp(12), dp(10), dp(12), dp(10));
        value.setTextSize(22);
        value.setTextColor(accent);
        value.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        TextView lbl = text(name, 12, false);
        lbl.setTextColor(muted);
        add(box, value, 0);
        add(box, lbl, 0);
        return box;
    }

    void showDashboard() {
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
        lens(profile, pane, 22);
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

        worker.execute(() -> {
            try {
                String enc = URLEncoder.encode(uid, "UTF-8");
                JSONObject uploads = accountPages(this,"/api/users/" + enc + "/uploads?paginated=true&summary=true&limit=50");
                JSONObject saved = accountPages(this,"/api/users/" + enc + "/saved?paginated=true&summary=true&limit=50");
                runOnUiThread(() -> {
                    status.setText("");
                    JSONObject uStats = uploads.optJSONObject("stats");
                    JSONArray uNotes = uploads.optJSONArray("notes");
                    JSONObject sStats = saved.optJSONObject("stats");
                    JSONArray sNotes = saved.optJSONArray("notes");
                    stUploads.setText(String.valueOf(uStats != null ? uStats.optInt("total") : (uNotes != null ? uNotes.length() : 0)));
                    stLikes.setText(String.valueOf(uStats != null ? uStats.optInt("likes") : 0));
                    stDownloads.setText(String.valueOf(uStats != null ? uStats.optInt("downloads") : 0));
                    stSaved.setText(String.valueOf(sStats != null ? sStats.optInt("total") : (sNotes != null ? sNotes.length() : 0)));

                    uploadsBox.removeAllViews();
                    if (uNotes == null || uNotes.length() == 0) {
                        TextView empty = text("No uploads yet. Tap Upload notes to share a PDF.", 13, false);
                        empty.setTextColor(muted);
                        empty.setPadding(dp(6), dp(4), dp(6), dp(4));
                        add(uploadsBox, empty, 0);
                    } else {
                        for (int i = 0; i < uNotes.length(); i++) {
                            JSONObject note = uNotes.optJSONObject(i);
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
    }

    View noteRow(JSONObject n, boolean owner) {
        LinearLayout card = stack(true);
        lens(card, pane, 18);
        card.setPadding(dp(14), dp(12), dp(14), dp(12));
        add(card, text(n.optString("title", "Untitled"), 16, true), 0);
        TextView meta = text(n.optString("subject") + "  ·  " + n.optString("semester"), 13, false);
        meta.setTextColor(muted);
        add(card, meta, 0);
        LinearLayout row = stack(false);
        add(row, link("Open PDF", v -> startActivity(new Intent(this, Reader.class)
                .putExtra("url", n.optString("downloadUrl"))
                .putExtra("title", n.optString("title")))), 0);
        if (owner) {
            add(row, link("Edit", v -> showNoteForm(n)), 0);
            add(row, link("Delete", v -> confirmDelete(n)), 0);
        } else {
            add(row, link("Unsave", v -> worker.execute(() -> {
                try {
                    api(this, "POST", "/api/notes/" + URLEncoder.encode(n.optString("id"), "UTF-8") + "/save", new JSONObject(), true);
                    runOnUiThread(this::showDashboard);
                } catch (Exception e) {
                    runOnUiThread(() -> message(e.getMessage()));
                }
            })), 0);
        }
        add(card, row, 0);
        return card;
    }

    void confirmDelete(JSONObject n) {
        new AlertDialog.Builder(this, dark ? android.R.style.Theme_Material_Dialog_Alert : android.R.style.Theme_Material_Light_Dialog_Alert)
                .setTitle("Delete note")
                .setMessage("Delete \"" + n.optString("title") + "\" from NotePilot?\n\n"+("cloudflare-do".equals(n.optString("storageProvider"))?"The uploaded PDF will also be deleted.":"The original file will remain in Google Drive."))
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Delete", (d, w) -> worker.execute(() -> {
                    try {
                        api(this, "DELETE", "/api/notes/" + URLEncoder.encode(n.optString("id"), "UTF-8"), null, true);
                        runOnUiThread(() -> {
                            message("Note deleted.");
                            showDashboard();
                        });
                    } catch (Exception e) {
                        runOnUiThread(() -> message(e.getMessage()));
                    }
                })).show();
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
        if (requestCode == PICK_PDF && resultCode == RESULT_OK && data != null && data.getData() != null) {
            pickedPdfUri = data.getData();
            pickedPdfName = "selected.pdf";
            try (android.database.Cursor cursor = getContentResolver().query(pickedPdfUri, null, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIdx = cursor.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                    if (nameIdx >= 0) pickedPdfName = cursor.getString(nameIdx);
                }
            } catch (Exception ignored) {}
            if (pickedPdfLabel != null) pickedPdfLabel.setText(pickedPdfName);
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
        boolean isEdit = existing != null;
        content.removeAllViews();
        ((ScrollView)content.getParent()).scrollTo(0,0);
        topBar(isEdit ? "Edit note" : "Upload notes", "Dashboard", v -> showDashboard());

        LinearLayout card = stack(true);
        lens(card, pane, 22);
        card.setPadding(dp(16), dp(14), dp(16), dp(18));

        final String[] selectedSem = {isEdit && !existing.optString("semester").isEmpty() ? existing.optString("semester") : "Semester 1"};
        final String[] selectedCat = {isEdit && !existing.optString("category").isEmpty() ? existing.optString("category") : CATEGORIES[0]};

        EditText title = input("Note title", isEdit ? existing.optString("title") : "", InputType.TYPE_CLASS_TEXT, false);
        add(card, label("Title *"), 0);
        add(card, title, 0);

        EditText subject = input("Subject name", isEdit ? existing.optString("subject") : "", InputType.TYPE_CLASS_TEXT, false);
        add(card, label("Subject *"), 0);
        add(card, subject, 0);

        Button semBtn = button(selectedSem[0], false, null);
        semBtn.setOnClickListener(v -> {
            String[] opts = new String[8];
            for (int i = 0; i < 8; i++) opts[i] = "Semester " + (i + 1);
            choose("Semester", opts, s -> { selectedSem[0] = s; semBtn.setText(s); });
        });
        Button catBtn = button(selectedCat[0], false, null);
        catBtn.setOnClickListener(v -> choose("Category", CATEGORIES, s -> { selectedCat[0] = s; catBtn.setText(s); }));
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
            branchSet.add("IT");
        }
        LinearLayout branchRow = stack(false);
        CheckBox[] branchChecks = new CheckBox[BRANCHES.length];
        for (int i = 0; i < BRANCHES.length; i++) {
            CheckBox cb = new CheckBox(this);
            cb.setText(BRANCHES[i]);
            cb.setTextColor(ink);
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

        EditText driveLink = isEdit ? null : input("https://drive.google.com/file/d/...", "", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, false);
        if (!isEdit) {
            pickedPdfUri = null;
            pickedPdfName = null;
            add(card, label("PDF file (up to 25 MB) *"), 0);
            LinearLayout pickRow = stack(false);
            Button pickBtn = button("Choose PDF…", false, v -> {
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType("application/pdf");
                startActivityForResult(pick, PICK_PDF);
            });
            pickedPdfLabel = text("No PDF selected yet", 13, false);
            pickedPdfLabel.setTextColor(muted);
            pickedPdfLabel.setPadding(dp(8), 0, 0, 0);
            add(pickRow, pickBtn, 0);
            add(pickRow, pickedPdfLabel, 1);
            add(card, pickRow, 0);

            add(card, label("Or paste a public Google Drive PDF link"), 0);
            add(card, driveLink, 0);
            add(card, notice("Who can see this PDF?",
                    "Anyone with the link can read and download your PDF. Only share material you have permission to publish."), 0);
        }

        TextView status = text("", 13, false);
        status.setTextColor(muted);
        status.setPadding(dp(4), dp(8), dp(4), 0);

        Button submit = button(isEdit ? "Save changes" : "Publish note", true, null);
        submit.setOnClickListener(v -> {
            if (busy) return;
            String t = title.getText().toString().trim();
            String s = subject.getText().toString().trim();
            JSONArray br = new JSONArray();
            for (CheckBox cb : branchChecks) if (cb.isChecked()) br.put(cb.getText().toString());
            if (t.isEmpty()) { status.setText("Enter a title."); return; }
            if (s.isEmpty()) { status.setText("Enter a subject."); return; }
            if (br.length() == 0) { status.setText("Select at least one branch."); return; }
            JSONArray tg = new JSONArray();
            for (String part : tags.getText().toString().split(",")) {
                String clean = part.trim();
                if (!clean.isEmpty()) tg.put(clean);
            }
            String driveId = (isEdit || pickedPdfUri != null) ? null : extractDriveId(driveLink.getText().toString());
            if (!isEdit && pickedPdfUri == null && driveId == null) {
                status.setText("Choose a local PDF file or paste a valid public Google Drive PDF link.");
                return;
            }
            busy = true;
            submit.setEnabled(false);
            status.setText(isEdit ? "Saving changes…" : (pickedPdfUri != null ? "Uploading PDF…" : "Publishing note…"));
            final android.net.Uri uploadUri = pickedPdfUri;
            final String uploadName = pickedPdfName;
            final String details = desc.getText().toString().trim();
            final String sem = selectedSem[0], cat = selectedCat[0];
            worker.execute(() -> {
                try {
                    JSONObject note = new JSONObject()
                            .put("title", t).put("subject", s).put("branches", br)
                            .put("semester", sem).put("category", cat)
                            .put("description", details).put("tags", tg);
                    if (isEdit) {
                        api(this, "PUT", "/api/notes/" + URLEncoder.encode(existing.optString("id"), "UTF-8"), note, true);
                    } else if (uploadUri != null) {
                        uploadPdf(this, uploadUri, uploadName, note);
                    } else {
                        JSONObject meta = new JSONObject()
                                .put("storageProvider", "google-drive")
                                .put("storagePath", driveId)
                                .put("fileName", t + ".pdf")
                                .put("fileSize", 0)
                                .put("fileUrl", "https://drive.google.com/file/d/" + driveId + "/view?usp=drivesdk")
                                .put("downloadUrl", "https://drive.google.com/uc?export=download&id=" + driveId)
                                .put("previewUrl", "https://drive.google.com/file/d/" + driveId + "/preview");
                        api(this, "POST", "/api/notes", new JSONObject().put("note", note).put("uploadMeta", meta), true);
                    }
                    runOnUiThread(() -> {
                        busy = false;
                        message(isEdit ? "Note updated." : "Note published.");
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
