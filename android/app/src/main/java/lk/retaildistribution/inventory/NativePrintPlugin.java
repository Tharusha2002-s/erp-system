package lk.retaildistribution.inventory;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Prints the page currently shown in the app through the Android print
 * framework (installed printers, or "Save as PDF"). window.print() does
 * nothing inside an Android WebView, so the site calls this instead
 * (lib/native/print.ts). The page's print styles apply, so the app chrome is
 * hidden and documents print as they do in a browser.
 *
 * Optional widthMm / heightMm pick the paper (an 80 mm thermal receipt, say);
 * landscape=true suggests A4 landscape (reports). The owner can still change
 * the paper in the print screen.
 */
@CapacitorPlugin(name = "NativePrint")
public class NativePrintPlugin extends Plugin {

    private static final double MILS_PER_MM = 1000.0 / 25.4;

    @PluginMethod
    public void print(PluginCall call) {
        String name = call.getString("name", "Document");
        Double widthMm = call.getDouble("widthMm");
        Double heightMm = call.getDouble("heightMm");
        boolean landscape = Boolean.TRUE.equals(call.getBoolean("landscape", false));

        getActivity().runOnUiThread(() -> {
            try {
                PrintManager printManager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
                if (printManager == null) {
                    call.reject("Printing isn't available on this device.");
                    return;
                }
                PrintDocumentAdapter adapter = getBridge().getWebView().createPrintDocumentAdapter(name);
                PrintAttributes.Builder attributes = new PrintAttributes.Builder();
                if (widthMm != null && heightMm != null && widthMm > 0 && heightMm > 0) {
                    int width = (int) Math.round(widthMm * MILS_PER_MM);
                    int height = (int) Math.round(Math.min(heightMm, 2000) * MILS_PER_MM);
                    attributes.setMediaSize(new PrintAttributes.MediaSize("receipt_" + Math.round(widthMm), "Receipt " + Math.round(widthMm) + " mm", width, height));
                    attributes.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                } else if (landscape) {
                    attributes.setMediaSize(PrintAttributes.MediaSize.ISO_A4.asLandscape());
                } else {
                    attributes.setMediaSize(PrintAttributes.MediaSize.ISO_A4);
                }
                printManager.print(name, adapter, attributes.build());
                call.resolve();
            } catch (Exception e) {
                call.reject("Couldn't open the print screen: " + e.getMessage());
            }
        });
    }
}
