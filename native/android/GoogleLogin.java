package io.github.hannsraaz.notepilot;

import android.graphics.drawable.Drawable;
import android.os.CancellationSignal;
import android.text.InputType;
import android.widget.Button;
import android.widget.EditText;
import androidx.credentials.*;
import androidx.credentials.exceptions.*;
import com.google.android.libraries.identity.googleid.*;
import java.util.Locale;
import org.json.JSONObject;

/** Native Google picker for this phone or a single, explicitly approved PC. */
final class GoogleLogin {
    private final Account screen;
    private final CredentialManager manager;
    private final CancellationSignal cancellation = new CancellationSignal();
    private static final String WINDOWS = "/api/auth/windows/";

    GoogleLogin(Account screen) {
        this.screen = screen;
        manager = CredentialManager.create(screen);
    }

    Button signInButton() {
        Button button = screen.button("Continue with Google", false, v -> begin(null));
        Drawable logo = screen.getDrawable(R.drawable.google_g);
        logo.setBounds(0,0,screen.dp(20),screen.dp(20));
        button.setCompoundDrawablesRelative(logo,null,null,null);
        button.setCompoundDrawablePadding(screen.dp(8));
        return button;
    }

    Button windowsButton() {
        return screen.link("Sign in on Windows", v -> {
            if (screen.busy) return;
            EditText input = screen.input("ABCDE FGHJK", "", InputType.TYPE_CLASS_TEXT |
                    InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS, false);
            input.setSingleLine(true);
            Screen.Sheet prompt = screen.new Sheet("Sign in on Windows");
            prompt.explain("Enter the code shown on your own PC. Never use a code someone sent you.");
            screen.add(prompt.body,input,0);
            android.widget.TextView error=screen.text("",14,false);
            error.setAccessibilityLiveRegion(android.view.View.ACCESSIBILITY_LIVE_REGION_POLITE);
            screen.add(prompt.body,error,0);
            screen.add(prompt.body,screen.button("Check code",true,button -> {
                String code = input.getText().toString().toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
                if (!code.matches("[A-HJ-NP-Z2-9]{10}")) {
                    error.setText("Enter all 10 characters.");
                    return;
                }
                prompt.dismiss();
                begin(code);
            }),0);
            screen.add(prompt.body,screen.button("Cancel",false,b->prompt.cancel()),0);
            prompt.present();
        });
    }

    private boolean active() {
        return !screen.isFinishing() && !screen.isDestroyed() && !cancellation.isCanceled();
    }

    private void finish(String message) {
        screen.runOnUiThread(() -> {
            if (!active()) return;
            screen.busy = false;
            if (message != null) screen.message(message);
        });
    }

    private void begin(String code) {
        if (screen.busy || !active()) return;
        screen.busy = true;
        screen.worker.execute(() -> {
            try {
                String client = Account.api(screen,"GET","/api/config",null,false).getString("googleAuthClientId");
                String nonce = code == null ? null : Account.api(screen,"POST",WINDOWS+"challenge",
                        new JSONObject().put("code",code),false).getString("nonce");
                screen.runOnUiThread(() -> {
                    if (!active()) return;
                    if (code == null) { pick(client,null,null); return; }
                    screen.confirm("Approve this PC?","Check that NotePilot on your PC shows "+code.substring(0,5)+" "+code.substring(5)+
                            ". The Google account you choose will sign in on that PC. Your phone account stays the same.",
                        "Choose account",()->pick(client,code,nonce),()->finish(null));
                });
            } catch (Exception e) {
                finish(code==null ? "Unable to reach NotePilot. Check your connection." :
                        "Couldn’t check this code. Check your connection or get a new code on Windows.");
            }
        });
    }

    private void pick(String client,String code,String nonce) {
        try {
            GetSignInWithGoogleOption.Builder option = new GetSignInWithGoogleOption.Builder(client);
            if (nonce != null) option.setNonce(nonce);
            GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option.build()).build();
            manager.getCredentialAsync(screen,request,cancellation,screen::runOnUiThread,
                new CredentialManagerCallback<GetCredentialResponse,GetCredentialException>() {
                    @Override public void onResult(GetCredentialResponse response) {
                        if (!active()) return;
                        try {
                            Credential credential=response.getCredential();
                            if (!GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
                                finish("Choose a Google account to continue."); return;
                            }
                            String token=GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                            screen.worker.execute(()->exchange(code,token));
                        } catch (Exception e) { finish("Google could not verify this account. Please try again."); }
                    }
                    @Override public void onError(GetCredentialException error) {
                        finish(error instanceof GetCredentialCancellationException ? null :
                            "Check that Google Play services are up to date and a Google account is available.");
                    }
                });
        } catch (Exception e) { finish("Google sign-in is unavailable on this device."); }
    }

    private void exchange(String code,String token) {
        if (!active()) return;
        try {
            JSONObject body=new JSONObject().put("idToken",token);
            if (code!=null) {
                Account.api(screen,"POST",WINDOWS+"approve",body.put("code",code),false);
                finish("Approved. Finish signing in on your PC.");
                return;
            }
            JSONObject session=Account.api(screen,"POST","/api/auth/google",body,false);
            if (session.getString("token").isEmpty() || session.getJSONObject("user").getString("uid").isEmpty())
                throw new IllegalStateException();
            screen.runOnUiThread(()->{
                if (!active()) return;
                Account.saveSession(screen,session);
                screen.busy=false;
                if ("upload".equals(screen.pendingView)) screen.showNoteForm(null);
                else screen.showDashboard();
            });
        } catch (Exception e) {
            finish(code==null?"Google sign-in failed. Please try again.":"Approval failed. Request a new Windows code.");
        }
    }

    void clear() {
        manager.clearCredentialStateAsync(new ClearCredentialStateRequest(),null,screen::runOnUiThread,
            new CredentialManagerCallback<Void,ClearCredentialException>() {
                @Override public void onResult(Void ignored) {}
                @Override public void onError(ClearCredentialException error) { /* NotePilot session already removed. */ }
            });
    }
    void close() { cancellation.cancel(); }
}
