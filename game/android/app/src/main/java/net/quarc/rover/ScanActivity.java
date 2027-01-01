package net.quarc.rover;

import android.os.Bundle;
import android.view.ViewGroup;
import android.widget.TextView;

import com.journeyapps.barcodescanner.CaptureActivity;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;

/** The library's scanner: turning with the phone, without the red line, its words clear of the phone's bar. */
public class ScanActivity extends CaptureActivity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        DecoratedBarcodeView scanner = findViewById(com.google.zxing.client.android.R.id.zxing_barcode_scanner);
        scanner.getViewFinder().setLaserVisibility(false);
        TextView words = scanner.getStatusView();
        words.setTextSize(20);
        words.setOnApplyWindowInsetsListener((view, insets) -> {
            ViewGroup.MarginLayoutParams place = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            place.bottomMargin = insets.getSystemWindowInsetBottom() + Math.round(36 * getResources().getDisplayMetrics().density);
            view.setLayoutParams(place);
            return insets;
        });
    }
}
