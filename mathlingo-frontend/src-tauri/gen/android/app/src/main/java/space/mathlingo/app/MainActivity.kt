package space.mathlingo.app

import android.os.Bundle
import android.view.View
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/**
 * MathLingo Android shell (docs/ANDROID_CLIENT.md).
 *
 * The UI is the shared React frontend served locally by Tauri. Native code here
 * only adapts the WebView to the device:
 *  - system bars, display cutouts and the on-screen keyboard become padding of
 *    the content view, so the web layout never ends up under the status bar or
 *    the keyboard (Android 15+ always draws apps edge-to-edge);
 *  - the session cookie is flushed to disk when the app goes to background, so
 *    the session survives process death and restarts.
 */
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val bars = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or
          WindowInsetsCompat.Type.displayCutout() or
          WindowInsetsCompat.Type.ime()
      )
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    // Cookies stay first-party only: the app (https://app.mathlingo.space) and
    // the API (https://mathlingo.space) are the same site, so no third-party
    // cookies are needed.
    CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)
  }

  override fun onPause() {
    super.onPause()
    CookieManager.getInstance().flush()
  }
}
