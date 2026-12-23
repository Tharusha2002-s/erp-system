package lk.retaildistribution.inventory;

import android.os.Bundle;
import android.webkit.CookieManager;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(NativePrintPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    public void onPause() {
        super.onPause();
        // The WebView writes cookies to disk only now and then; save the session
        // cookie whenever the app leaves the screen so a login survives Android
        // closing the app in the background.
        CookieManager.getInstance().flush();
    }
}
