package com.uniquetreasure.wordrelay;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;

/** The whole app: a WebView that shows the game files bundled in the APK. No server is needed to start or play solo. */
public class LauncherActivity extends ComponentActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/index.html";
    private static final String SITE_HOST = "word-relay.onrender.com";

    private WebView web;
    private SpeechRecognizer recognizer;
    private int speechId;
    private String speechLang;
    private ActivityResultLauncher<String> askMic;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        askMic = registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            if (granted) listen();
            else speechFailed(speechId, "not-allowed");
        });

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#C9ECFF"));
        web = new WebView(this);
        root.addView(web);
        setContentView(root);
        // Android 15+ draws under the system bars and keyboard: keep the page inside what is visible.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);

        WebViewAssetLoader.AssetsPathHandler assets = new WebViewAssetLoader.AssetsPathHandler(this);
        WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/", path -> assets.handle(path.isEmpty() ? "index.html" : path))
                .build();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (HOST.equals(request.getUrl().getHost())) return false;
                open(new Intent(Intent.ACTION_VIEW, request.getUrl())); // outside links open in the browser
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient());
        web.addJavascriptInterface(new Bridge(), "AndroidApp");

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else finish();
            }
        });

        web.loadUrl(urlFor(getIntent()));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String url = urlFor(intent);
        if (!url.equals(START)) web.loadUrl(url); // an invite link while the app is already open
    }

    private static String urlFor(Intent intent) {
        Uri data = intent == null ? null : intent.getData();
        if (data == null || !SITE_HOST.equals(data.getHost())) return START;
        String room = data.getQueryParameter("room");
        return room == null || !room.matches("[A-Za-z0-9]{1,5}") ? START : START + "?room=" + room;
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (recognizer != null) emit(speechId, "end", "null"); // so the page starts a new session later
        stopListening();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        stopListening();
        web.destroy();
        super.onDestroy();
    }

    private void open(Intent intent) {
        try {
            startActivity(intent);
        } catch (ActivityNotFoundException ignored) {
            // no app can handle it
        }
    }

    private void emit(int id, String kind, String json) {
        web.evaluateJavascript("window.__speech&&__speech(" + id + "," + JSONObject.quote(kind) + "," + json + ")", null);
    }

    private void speechFailed(int id, String reason) {
        emit(id, "error", JSONObject.quote(reason));
        emit(id, "end", "null");
    }

    private void stopListening() {
        if (recognizer == null) return;
        recognizer.destroy();
        recognizer = null;
    }

    private void listen() {
        stopListening();
        final int id = speechId;
        recognizer = SpeechRecognizer.createSpeechRecognizer(this);
        recognizer.setRecognitionListener(new RecognitionListener() {
            private void results(String kind, Bundle b) {
                ArrayList<String> words = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                if (words != null) emit(id, kind, new JSONArray(words).toString());
            }

            @Override public void onReadyForSpeech(Bundle params) { emit(id, "ready", "null"); }
            @Override public void onPartialResults(Bundle partial) { results("partial", partial); }
            @Override public void onResults(Bundle all) { results("final", all); emit(id, "end", "null"); }

            @Override
            public void onError(int error) {
                if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) speechFailed(id, "not-allowed");
                else if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) speechFailed(id, "no-speech");
                else speechFailed(id, "network");
            }

            @Override public void onBeginningOfSpeech() { }
            @Override public void onRmsChanged(float rms) { }
            @Override public void onBufferReceived(byte[] buffer) { }
            @Override public void onEndOfSpeech() { }
            @Override public void onEvent(int type, Bundle params) { }
        });
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                .putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLang)
                .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                .putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
        recognizer.startListening(intent);
    }

    /** What the page may ask of the phone. Only the bundled page is ever loaded into this WebView. */
    private final class Bridge {
        @JavascriptInterface
        public boolean speechAvailable() {
            return SpeechRecognizer.isRecognitionAvailable(LauncherActivity.this);
        }

        @JavascriptInterface
        public void speechStart(int id, String lang) {
            runOnUiThread(() -> {
                speechId = id;
                speechLang = lang;
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) listen();
                else askMic.launch(Manifest.permission.RECORD_AUDIO);
            });
        }

        @JavascriptInterface
        public void speechStop() {
            runOnUiThread(LauncherActivity.this::stopListening);
        }

        @JavascriptInterface
        public void share(String text) {
            runOnUiThread(() -> open(Intent.createChooser(
                    new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null)));
        }
    }
}
