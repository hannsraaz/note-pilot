package io.github.hannsraaz.notepilot;

import android.os.Handler;
import android.os.Looper;
import okhttp3.*;
import org.json.JSONObject;
import java.util.function.Consumer;

// One foreground socket. Only the first encrypted frame carries the Firebase ID token.
final class Live extends WebSocketListener {
    private static final OkHttpClient client = new OkHttpClient.Builder().followRedirects(false).build();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Screen screen;
    private final Consumer<JSONObject> receive;
    private WebSocket current;
    private int failures;
    private boolean connected;
    private String token;
    private String note="";
    void watch(String id){
        if(note.equals(id))return;
        note=id;
        if(current!=null){stop();connected=false;start();}
    }

    Live(Screen screen, Consumer<JSONObject> receive) {
        this.screen = screen;
        this.receive = receive;
    }
    void start() {
        if (current != null || screen.isDestroyed()) return;
        token = Account.prefs(screen).getString("token", "");
        current = client.newWebSocket(new Request.Builder()
            .url(Account.API_BASE.replace("https:", "wss:") + "/api/live").build(), this);
    }
    void stop() {
        ui.removeCallbacksAndMessages(null);
        if (current != null) current.cancel();
        current = null;
        token = "";
    }
    @Override public void onOpen(WebSocket ws, Response response) {
        ui.post(() -> {
            if (ws == current) ws.send("{\"note\":"+JSONObject.quote(note)+",\"cards\":" + true + ",\"token\":" + JSONObject.quote(token) + "}");
        });
    }
    @Override public void onMessage(WebSocket ws, String text) {
        ui.post(() -> {
            if (ws != current) return;
            try {
                JSONObject event = new JSONObject(text);
                if ("ready".equals(event.optString("type"))) {
                    failures = 0;
                    long until = event.optLong("until");
                    if (until > 0) ui.postDelayed(() -> retry(ws,true), Math.max(1000,until-System.currentTimeMillis()));
                    if (connected) receive.accept(new JSONObject().put("type","resume"));
                    connected = true;
                } else receive.accept(event);
            } catch (org.json.JSONException ignored) { retry(ws,false); }
        });
    }
    @Override public void onClosing(WebSocket ws, int code, String reason) {
        ui.post(() -> retry(ws, code == 4001));
    }
    @Override public void onFailure(WebSocket ws, Throwable failure, Response response) {
        ui.post(() -> retry(ws,false));
    }
    private void retry(WebSocket ws, boolean renew) {
        if (ws != current) return;
        if (renew && token.equals(Account.prefs(screen).getString("token","")))
            screen.worker.execute(() -> Account.refreshToken(screen));
        stop();
        ui.postDelayed(this::start, Math.min(60000,1000L << Math.min(6,failures++)) + (long)(Math.random()*500));
    }
}
