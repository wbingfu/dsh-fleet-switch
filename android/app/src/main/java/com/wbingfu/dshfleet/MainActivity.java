package com.wbingfu.dshfleet;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.text.InputType;
import android.text.TextUtils;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;

public class MainActivity extends Activity {
    private static final String DEFAULT_URL = "http://192.168.2.67:3080";
    private static final String PREFS = "dsh_fleet_prefs";
    private static final String KEY_URL = "url";
    private static final String KEY_TOKEN = "token";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final String VERSION = "0.4.3";

    private WebView webView;
    private EditText editUrl;
    private EditText editToken;
    private CheckBox checkShowToken;
    private View setupView;
    private ProgressBar progressBar;
    private TextView titleView;
    private ValueCallback<Uri[]> filePathCallback;
    private String savedUrl = "";
    private String currentHost = "";
    private boolean setupVisible = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("#111827"));
        getWindow().setNavigationBarColor(Color.parseColor("#111827"));
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webView);
        editUrl = findViewById(R.id.editUrl);
        editToken = findViewById(R.id.editToken);
        checkShowToken = findViewById(R.id.checkShowToken);
        setupView = findViewById(R.id.setupView);
        progressBar = findViewById(R.id.progressBar);
        titleView = findViewById(R.id.titleView);

        Button btnBack = findViewById(R.id.btnBack);
        Button btnRefresh = findViewById(R.id.btnRefresh);
        Button btnSettings = findViewById(R.id.btnSettings);
        Button btnOpen = findViewById(R.id.btnOpen);
        Button btnClear = findViewById(R.id.btnClear);

        configureWebView();

        btnBack.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (webView != null && webView.canGoBack()) {
                    webView.goBack();
                } else {
                    toast("没有上一页");
                }
            }
        });
        btnRefresh.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                if (webView != null) webView.reload();
            }
        });
        btnSettings.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                showSetup(true);
            }
        });
        btnOpen.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                saveAndOpen();
            }
        });
        btnClear.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                clearLogin();
            }
        });
        checkShowToken.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
            @Override public void onCheckedChanged(CompoundButton buttonView, boolean isChecked) {
                int start = editToken.getSelectionStart();
                int end = editToken.getSelectionEnd();
                editToken.setInputType(InputType.TYPE_CLASS_TEXT | (isChecked
                        ? InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                        : InputType.TYPE_TEXT_VARIATION_PASSWORD));
                if (start >= 0 && end >= 0) editToken.setSelection(start, end);
            }
        });

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String url = prefs.getString(KEY_URL, "");
        String token = prefs.getString(KEY_TOKEN, "");
        if (url == null || url.trim().isEmpty()) {
            showSetup(true);
        } else {
            savedUrl = url;
            showSetup(false);
            openWeb(url, token == null ? "" : token);
        }
    }

    private void configureWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setUserAgentString(s.getUserAgentString() + " DSHFleet/" + VERSION);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return handleUri(request.getUrl());
            }

            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return handleUri(Uri.parse(url));
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (progressBar != null) progressBar.setVisibility(View.GONE);
                String title = view.getTitle();
                if (title != null && !title.trim().isEmpty()) {
                    titleView.setText(title.trim());
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    showOffline(view, request.getUrl().toString(),
                            error == null ? "网络错误" : String.valueOf(error.getDescription()));
                }
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                toast("HTTPS 证书校验失败");
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                if (progressBar == null) return;
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                } else {
                    progressBar.setVisibility(View.VISIBLE);
                    progressBar.setProgress(newProgress);
                }
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                    FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(Intent.createChooser(intent, "选择文件"), REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    toast("无法打开文件选择器");
                    return false;
                }
            }

            @Override
            public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(currentHost.isEmpty() ? "DSH" : currentHost)
                        .setMessage(message)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) { result.confirm(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                        })
                        .show();
                return true;
            }

            @Override
            public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(currentHost.isEmpty() ? "DSH" : currentHost)
                        .setMessage(message)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) { result.confirm(); }
                        })
                        .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) { result.cancel(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                        })
                        .show();
                return true;
            }

            @Override
            public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                    final JsPromptResult result) {
                final EditText input = new EditText(MainActivity.this);
                input.setSingleLine(true);
                input.setText(defaultValue == null ? "" : defaultValue);
                new AlertDialog.Builder(MainActivity.this)
                        .setTitle(message == null || message.isEmpty()
                                ? (currentHost.isEmpty() ? "DSH" : currentHost) : message)
                        .setView(input)
                        .setPositiveButton("确定", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) { result.confirm(input.getText().toString()); }
                        })
                        .setNegativeButton("取消", new DialogInterface.OnClickListener() {
                            @Override public void onClick(DialogInterface dialog, int which) { result.cancel(); }
                        })
                        .setOnCancelListener(new DialogInterface.OnCancelListener() {
                            @Override public void onCancel(DialogInterface dialog) { result.cancel(); }
                        })
                        .show();
                return true;
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition,
                    String mimetype, long contentLength) {
                if (url != null && !url.isEmpty()) openExternal(Uri.parse(url));
            }
        });
    }

    private boolean handleUri(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        if (scheme == null) return false;
        scheme = scheme.toLowerCase(Locale.ROOT);
        if (scheme.equals("http") || scheme.equals("https")) {
            String host = uri.getHost();
            if (host != null && host.equalsIgnoreCase(currentHost)) return false;
            openExternal(uri);
            return true;
        }
        if (scheme.equals("about") || scheme.equals("data") || scheme.equals("javascript")
                || scheme.equals("blob")) {
            return false;
        }
        openExternal(uri);
        return true;
    }

    private void openExternal(Uri uri) {
        try {
            Intent intent;
            if ("intent".equalsIgnoreCase(uri.getScheme())) {
                intent = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.setComponent(null);
                intent.setSelector(null);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, uri);
            }
            startActivity(intent);
        } catch (Exception e) {
            toast("无法打开链接");
        }
    }

    private void showOffline(WebView view, String failedUrl, String description) {
        String html = "<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>DSH 连接失败</title><style>"
                + "body{font-family:sans-serif;padding:24px;color:#111827;background:#fff}"
                + "h2{font-size:18px;margin:0 0 12px}p{color:#6b7280;font-size:14px;line-height:1.6;word-break:break-all}"
                + "a{display:inline-block;margin-top:16px;padding:10px 18px;background:#2563eb;color:#fff;border-radius:8px;text-decoration:none}"
                + "</style></head><body><h2>无法连接到 DSH</h2><p>"
                + TextUtils.htmlEncode(description == null ? "" : description)
                + "</p><p>" + TextUtils.htmlEncode(failedUrl == null ? "" : failedUrl)
                + "</p><a href=\"" + TextUtils.htmlEncode(failedUrl == null ? savedUrl : failedUrl)
                + "\">重试</a></body></html>";
        view.loadDataWithBaseURL(savedUrl.isEmpty() ? null : savedUrl, html, "text/html", "utf-8", null);
        if (progressBar != null) progressBar.setVisibility(View.GONE);
    }

    private void saveAndOpen() {
        String raw = editUrl.getText().toString().trim();
        if (raw.isEmpty()) {
            toast("请输入服务器地址");
            return;
        }
        if (!raw.startsWith("http://") && !raw.startsWith("https://")) raw = "http://" + raw;
        Uri uri = Uri.parse(raw);
        String host = uri.getHost();
        if (host == null || host.isEmpty()) {
            toast("服务器地址无效");
            return;
        }
        String token = editToken.getText().toString().trim();
        String queryToken = uri.getQueryParameter("token");
        if (queryToken != null && !queryToken.isEmpty()) {
            token = queryToken;
            uri = uri.buildUpon().clearQuery().build();
            raw = uri.toString();
        }
        while (raw.endsWith("/")) raw = raw.substring(0, raw.length() - 1);
        if (raw.isEmpty()) {
            raw = uri.getScheme() + "://" + host + (uri.getPort() > 0 ? ":" + uri.getPort() : "");
        }
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString(KEY_URL, raw)
                .putString(KEY_TOKEN, token)
                .apply();
        editUrl.setText(raw);
        editToken.setText(token);
        showSetup(false);
        openWeb(raw, token);
    }

    private void openWeb(String base, String token) {
        savedUrl = base;
        Uri uri = Uri.parse(base);
        currentHost = uri.getHost() == null ? "" : uri.getHost();
        titleView.setText(currentHost.isEmpty() ? "DSH" : currentHost);
        String target = base;
        if (token != null && !token.isEmpty()) {
            target = Uri.parse(base).buildUpon()
                    .appendQueryParameter("token", token)
                    .build().toString();
        }
        webView.loadUrl(target);
    }

    private void clearLogin() {
        final CookieManager cm = CookieManager.getInstance();
        cm.removeAllCookies(new ValueCallback<Boolean>() {
            @Override public void onReceiveValue(Boolean value) {
                cm.flush();
            }
        });
        WebStorage.getInstance().deleteAllData();
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove(KEY_TOKEN).apply();
        editToken.setText("");
        toast("已清除登录状态和令牌，点「打开 DSH」重新登录");
    }

    private void showSetup(boolean show) {
        setupVisible = show;
        setupView.setVisibility(show ? View.VISIBLE : View.GONE);
        if (show) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            String cur = savedUrl.isEmpty() ? prefs.getString(KEY_URL, "") : savedUrl;
            editUrl.setText(cur == null || cur.trim().isEmpty() ? DEFAULT_URL : cur);
            String token = prefs.getString(KEY_TOKEN, "");
            editToken.setText(token == null ? "" : token);
        } else {
            hideKeyboard();
        }
    }

    private void hideKeyboard() {
        try {
            InputMethodManager imm = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
            View focus = getCurrentFocus();
            if (imm != null && focus != null) {
                imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
            } else if (imm != null && editUrl != null) {
                imm.hideSoftInputFromWindow(editUrl.getWindowToken(), 0);
            }
        } catch (Exception ignored) {
        }
    }

    private void toast(String message) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == RESULT_OK && data != null) {
                    ClipData clip = data.getClipData();
                    if (clip != null) {
                        int count = clip.getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = clip.getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[] { data.getData() };
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onBackPressed() {
        if (setupVisible) {
            if (!savedUrl.isEmpty()) {
                showSetup(false);
            } else {
                super.onBackPressed();
            }
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onPause() {
        super.onPause();
        try { CookieManager.getInstance().flush(); } catch (Exception ignored) { }
        if (webView != null) webView.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            ViewGroup parent = (ViewGroup) webView.getParent();
            if (parent != null) parent.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
