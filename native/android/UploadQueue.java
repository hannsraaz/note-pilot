package io.github.hannsraaz.notepilot;

import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.text.*;
import android.view.*;
import android.widget.*;
import java.io.IOException;
import java.util.*;
import java.util.regex.*;
import org.json.*;

// One form owns the queue. Only the current local PDF is read into memory.
final class UploadQueue {
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_-]{10,150}");
    private static final Pattern FILE = Pattern.compile("/file/(?:u/[0-9]+/)?d/([A-Za-z0-9_-]{10,150})(?:/(?:view|preview|edit))?/?");

    static String driveId(String value) {
        String link = value.trim();
        if (ID.matcher(link).matches()) return link; // Existing Android file-ID shortcut.
        Uri uri = Uri.parse(link);
        if (!"https".equalsIgnoreCase(uri.getScheme()) ||
                !"drive.google.com".equalsIgnoreCase(uri.getAuthority())) return null;
        Matcher file = FILE.matcher(uri.getPath());
        if (file.matches()) return file.group(1);
        if (!"/open".equals(uri.getPath()) && !"/uc".equals(uri.getPath())) return null;
        String id = uri.getQueryParameter("id");
        return id != null && ID.matcher(id).matches() ? id : null;
    }

    private static JSONObject reference(String id, String title) throws JSONException {
        String base = "https://drive.google.com/file/d/" + id;
        return new JSONObject()
                .put("storageProvider", "google-drive-link").put("storagePath", id)
                .put("fileName", title + ".pdf").put("fileSize", 0)
                .put("fileUrl", base + "/view").put("previewUrl", base + "/preview")
                .put("downloadUrl", "https://drive.google.com/uc?export=download&id=" + id);
    }

    private static final class Item {
        final Uri uri;
        final String id, name;
        EditText title;
        TextView state;
        Button remove;
        Item(Uri uri, String id, String name) {
            this.uri = uri;
            this.id = id;
            this.name = name;
        }
        String key() { return uri == null ? "drive:" + id : uri.toString(); }
    }

    private final Account screen;
    private final ArrayList<Item> items = new ArrayList<>();
    private final LinearLayout rows;
    private final EditText links;
    private final TextView count, feedback;
    private final Button submit;
    private int completed;

    UploadQueue(Account screen, Button submit) {
        this.screen = screen;
        this.submit = submit;
        LinearLayout sources = screen.stack(true);
        screen.lens(sources, screen.pane, 22);
        sources.setPadding(screen.dp(14), screen.dp(14), screen.dp(14), screen.dp(14));
        screen.add(sources, screen.heading("Add PDFs", 20), 0);
        screen.add(sources, screen.text("Select multiple PDFs up to 25 MB each, add Drive links, or combine both.", 14, false), 0);
        screen.add(sources, screen.button("Choose PDFs", false, v -> {
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/pdf").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            screen.startActivityForResult(pick, Account.PICK_PDF);
        }), 0);
        screen.add(sources, screen.label("Google Drive links"), 0);
        links = screen.input("Paste one PDF link per line", "",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, true);
        screen.add(sources, links, 0);
        screen.add(sources, screen.text("Set each PDF to “Anyone with the link” in Drive. Linked files stay in Drive.", 13, false), 0);
        screen.add(sources, screen.button("Add links", false, v -> addLinks()), 0);
        feedback = screen.text("", 14, true);
        feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        feedback.setVisibility(View.GONE);
        screen.add(sources, feedback, 0);
        screen.add(screen.content, sources, 0);

        rows = screen.stack(true);
        screen.lens(rows, screen.pane, 22);
        rows.setPadding(screen.dp(14), screen.dp(12), screen.dp(14), screen.dp(12));
        count = screen.heading("", 18);
        screen.add(rows, count, 0);
        screen.add(rows, screen.text("Edit each title. Course details below apply to every note.", 13, false), 0);
        screen.add(screen.content, rows, 0);
        updateCount();
    }

    private void report(String message) {
        feedback.setText(message);
        feedback.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void addLinks() {
        if (screen.busy) return;
        ArrayList<Item> batch = new ArrayList<>();
        String[] lines = links.getText().toString().split("\\r?\\n");
        for (int i = 0; i < lines.length; i++) {
            if (lines[i].trim().isEmpty()) continue;
            String id = driveId(lines[i]);
            if (id == null) {
                report("Check line " + (i + 1) + ". Use a Drive file link, not a folder.");
                return;
            }
            batch.add(new Item(null, id, "Drive · " + id));
        }
        if (batch.isEmpty()) { report("Paste a Google Drive PDF link first."); return; }
        if (append(batch)) {
            links.setText("");
            batch.get(0).title.requestFocus();
        }
    }

    void picked(Intent data) {
        if (screen.busy) return;
        LinkedHashSet<Uri> uris = new LinkedHashSet<>();
        if (data.getData() != null) uris.add(data.getData());
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
        }
        if (uris.isEmpty()) return;
        screen.busy = true;
        submit.setEnabled(false);
        report("Checking PDFs…");
        screen.worker.execute(() -> {
            ArrayList<Item> batch = new ArrayList<>();
            String error = "";
            try {
                for (Uri uri : uris) batch.add(localItem(uri));
            } catch (Exception failure) {
                error = failure instanceof IOException ? failure.getMessage() : "Could not read the selection. Choose the PDFs again.";
            }
            String message = error;
            screen.runOnUiThread(() -> {
                if (!active()) return;
                screen.busy = false;
                submit.setEnabled(true);
                if (message.isEmpty()) append(batch);
                else report(message);
            });
        });
    }

    private Item localItem(Uri uri) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IOException("Choose PDFs from the file picker.");
        String name = "Document.pdf";
        try (Cursor cursor = screen.getContentResolver().query(uri,
                new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int label = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                int size = cursor.getColumnIndex(OpenableColumns.SIZE);
                if (label >= 0 && !cursor.isNull(label)) name = cursor.getString(label);
                if (size >= 0 && !cursor.isNull(size) && (cursor.getLong(size) == 0 || cursor.getLong(size) > 25L * 1024 * 1024))
                    throw new IOException(name + " must be a nonempty PDF up to 25 MB.");
            }
        }
        return new Item(uri, null, name);
    }

    private boolean append(List<Item> batch) {
        HashSet<String> keys = new HashSet<>();
        for (Item item : items) keys.add(item.key());
        for (Item item : batch) {
            if (!keys.add(item.key())) {
                report("Already listed: " + item.name + ". Nothing added.");
                return false;
            }
        }
        report("");
        for (Item item : batch) {
            items.add(item);
            LinearLayout row = screen.stack(true);
            item.state = screen.label(item.name);
            screen.add(row, item.state, 0);
            LinearLayout fields = screen.stack(false);
            item.title = screen.input("Note title", item.uri == null ? "" : item.name.replaceFirst("(?i)\\.pdf$", ""),
                    InputType.TYPE_CLASS_TEXT, false);
            item.title.setId(View.generateViewId());
            item.state.setLabelFor(item.title.getId());
            item.remove = screen.link("Remove", v -> {
                if (screen.busy) return;
                items.remove(item);
                rows.removeView(row);
                updateCount();
            });
            item.remove.setContentDescription("Remove " + item.name);
            screen.add(fields, item.title, 1);
            screen.add(fields, item.remove, 0);
            screen.add(row, fields, 0);
            screen.add(rows, row, 0);
        }
        updateCount();
        return true;
    }

    private void updateCount() {
        rows.setVisibility(items.isEmpty() ? View.GONE : View.VISIBLE);
        count.setText(items.size() == 1 ? "1 note" : items.size() + " notes");
        int remaining = items.size() - completed;
        submit.setText(remaining == 0 ? "Publish notes" : remaining == 1 ? "Publish note" : "Publish " + remaining + " notes");
    }

    boolean ready(TextView status) {
        if (!links.getText().toString().trim().isEmpty()) {
            addLinks();
            status.setText("Review the Drive links and titles before publishing.");
            return false;
        }
        if (items.size() == completed) { status.setText("Choose PDFs or add Drive links."); return false; }
        for (Item item : items) {
            if (item.title.getText().toString().trim().isEmpty()) {
                status.setText("Give each PDF a title.");
                item.title.requestFocus();
                screen.message("Enter a title for " + item.name);
                return false;
            }
        }
        return true;
    }

    private boolean active() {
        return !screen.isFinishing() && !screen.isDestroyed() && screen.queue == this;
    }

    private void lock(View view, boolean locked) {
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup)view;
            for (int i = 0; i < group.getChildCount(); i++) lock(group.getChildAt(i), locked);
        } else if (view.isClickable() || view instanceof EditText) view.setEnabled(!locked);
    }

    // Publish serially. Only advance after a successful response, never resubmit completed rows.
    void publish(JSONObject shared, TextView status) {
        screen.busy = true;
        lock(screen.content, true);
        publishNext(shared, status);
    }

    private void publishNext(JSONObject shared, TextView status) {
        Item item = items.get(completed);
        String title = item.title.getText().toString().trim();
        String progress = "Publishing " + (completed + 1) + " of " + items.size();
        submit.setText(progress + "…");
        status.setText(title);
        item.state.setText(progress + " · " + item.name);
        screen.worker.execute(() -> {
            try {
                JSONObject note = new JSONObject(shared.toString()).put("title", title);
                if (item.uri != null) {
                    Account.uploadPdf(screen, item.uri, item.name, note);
                } else {
                    Account.api(screen, "POST", "/api/notes",
                            new JSONObject().put("note", note).put("uploadMeta", reference(item.id, title)), true);
                }
                screen.runOnUiThread(() -> {
                    if (!active()) return;
                    completed++;
                    item.state.setText("Published · " + item.name);
                    item.remove.setVisibility(View.GONE);
                    if (completed < items.size()) publishNext(shared, status);
                    else {
                        screen.busy = false;
                        screen.message(completed == 1 ? "Note published." : completed + " notes published.");
                        screen.showDashboard();
                    }
                });
            } catch (Exception failure) {
                screen.runOnUiThread(() -> {
                    if (!active()) return;
                    screen.busy = false;
                    lock(screen.content, false);
                    for (int i = 0; i < completed; i++) items.get(i).title.setEnabled(false);
                    item.state.setText("Paused · " + item.name);
                    status.setText("Paused at " + (completed + 1) + " of " + items.size() + ". " +
                            failure.getMessage() + " Check your dashboard before retrying if the connection dropped.");
                    submit.setText("Retry and continue");
                });
            }
        });
    }
}
