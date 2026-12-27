package co.ayrapetov.vesta;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.inputmethod.InputMethodManager;
import android.widget.*;
import java.math.BigDecimal;
import java.text.NumberFormat;
import java.util.Locale;

public final class MainActivity extends Activity {
    private static final int PAPER = 0xfffaf8f4, WINE = 0xff702037, INK = 0xff2c1720;
    private static final int FULL = ViewGroup.LayoutParams.MATCH_PARENT, AUTO = ViewGroup.LayoutParams.WRAP_CONTENT;
    private static final int HOME = 0, BUDGET = 1, SHOP = 2;
    private static final String[] FIELDS = {"Outfit limit", "Clothes", "Shoes", "Accessories", "Tax and shipping", "Shopping note"};
    private final EditText[] inputs = new EditText[FIELDS.length];
    private final NumberFormat dollars = NumberFormat.getCurrencyInstance(Locale.US);
    private FrameLayout pages;
    private View home, budget, webPage;
    private TextView total, balance, homeBalance;
    private ImageView photo;
    private Button resume, returnTo;
    private SharedPreferences prefs;
    private ShopView web;
    private int screen, beforeBudget;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("outfit-budget", MODE_PRIVATE);
        pages = new FrameLayout(this);
        pages.setBackgroundColor(PAPER);
        setContentView(pages);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setNavigationBarColor(PAPER);
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(light, light);
            pages.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets safe = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
                return WindowInsets.CONSUMED;
            });
            pages.requestApplyInsets();
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        }
        CaptureProvider.clear(this);
        home = homePage();
        budget = budgetPage();
        pages.addView(home);
        pages.addView(budget);
        updateBudget();
        show(state != null && state.getBoolean("budget") ? BUDGET : HOME);
    }

    private int dp(int value) {
        return Math.round(getResources().getDisplayMetrics().density * value);
    }

    private LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }

    private ScrollView scroll(LinearLayout box) {
        ScrollView view = new ScrollView(this);
        view.setFillViewport(true);
        view.addView(box, FULL, AUTO);
        return view;
    }

    private TextView text(String value, int size, boolean title) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(size);
        t.setTextColor(title ? WINE : INK);
        t.setIncludeFontPadding(false);
        t.setLineSpacing(dp(2), 1f);
        if (title) {
            t.setTypeface(Typeface.SERIF);
            if (Build.VERSION.SDK_INT >= 28) t.setAccessibilityHeading(true);
        }
        return t;
    }

    private Button action(String value, boolean primary, Runnable handler) {
        Button b = new Button(this);
        b.setAllCaps(false);
        b.setText(value);
        b.setTextSize(16);
        b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setMinHeight(dp(48));
        b.setMinimumHeight(dp(48));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(10), dp(10), dp(10), dp(10));
        b.setTextColor(primary ? PAPER : WINE);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(primary ? WINE : PAPER);
        bg.setCornerRadius(dp(12));
        if (!primary) bg.setStroke(dp(1), 0xffcbb8ba);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(primary ? 0x55ffffff : 0x22702037), bg, null));
        b.setStateListAnimator(null);
        b.setOnClickListener(v -> handler.run());
        return b;
    }

    private void add(LinearLayout parent, View child, int gap) {
        LinearLayout.LayoutParams layout = new LinearLayout.LayoutParams(FULL, AUTO);
        layout.topMargin = dp(gap);
        parent.addView(child, layout);
    }

    private LinearLayout bar(boolean atHome, boolean inShop) {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(14), dp(6), dp(14), dp(6));
        if (!atHome) row.addView(action("Home", false, () -> show(HOME)));
        if (inShop) {
            // The embedded storefront and stylist both have their own linked masthead.
            row.addView(new Space(this), new LinearLayout.LayoutParams(0, 1, 1));
        } else {
            TextView name = text("Vesta", atHome ? 39 : 26, true);
            name.setGravity(atHome ? Gravity.START : Gravity.CENTER);
            row.addView(name, new LinearLayout.LayoutParams(0, AUTO, 1));
        }
        if (atHome || inShop) row.addView(action("Budget", false, () -> show(BUDGET)));
        else {
            returnTo = action("Resume", false, () -> show(SHOP));
            row.addView(returnTo);
        }
        return row;
    }

    private int coverHeight(Configuration config) {
        return dp(Math.min(325, Math.max(115, config.screenHeightDp / 3)));
    }

    @Override public void onConfigurationChanged(Configuration config) {
        super.onConfigurationChanged(config);
        photo.getLayoutParams().height = coverHeight(config);
        photo.requestLayout();
        pages.requestApplyInsets();
    }

    private View homePage() {
        LinearLayout content = column();
        content.addView(bar(true, false));
        photo = new ImageView(this);
        photo.setImageResource(R.drawable.campaign);
        // Fit the jacket to the width while keeping the top of the portrait visible.
        photo.setScaleType(ImageView.ScaleType.MATRIX);
        photo.addOnLayoutChangeListener((v, left, top, right, bottom, ol, ot, or, ob) -> {
            if (photo.getDrawable() == null || right <= left || bottom <= top) return;
            int w = photo.getDrawable().getIntrinsicWidth(), h = photo.getDrawable().getIntrinsicHeight();
            if (w <= 0 || h <= 0) return;
            float scale = Math.max((right - left) / (float) w, (bottom - top) / (float) h);
            android.graphics.Matrix crop = new android.graphics.Matrix();
            crop.setScale(scale, scale);
            crop.postTranslate((right - left - w * scale) / 2f, 0);
            photo.setImageMatrix(crop);
        });
        photo.setContentDescription("A brown leather jacket, cream tank and pleated trousers");
        content.addView(photo, FULL, coverHeight(getResources().getConfiguration()));
        LinearLayout body = column();
        body.setPadding(dp(20), dp(18), dp(20), dp(26));
        content.addView(body);
        add(body, text("What should I wear?", 30, true), 0);
        add(body, text("Start with a photo of yourself or an outfit you love.", 16, false), 8);
        resume = action("Resume shopping", false, () -> show(SHOP));
        add(body, resume, 14);
        add(body, action("Find my look", true, () -> openShop(true)), 14);
        add(body, action("Shop by item", false, () -> openShop(false)), 10);
        homeBalance = text("", 18, true);
        add(body, homeBalance, 22);
        add(body, text("Plan the cost of a look in Budget, even offline. Shopping and styling use the internet.", 15, false), 6);
        return scroll(content);
    }

    private View budgetPage() {
        LinearLayout content = column();
        content.addView(bar(false, false));
        LinearLayout body = column();
        body.setFocusableInTouchMode(true);
        body.setPadding(dp(20), dp(10), dp(20), dp(32));
        content.addView(body);
        add(body, text("Outfit budget", 31, true), 0);
        add(body, text("Enter estimates in US dollars. This plan saves on your phone. Manage actual pieces in Saved.", 15, false), 8);
        total = text("", 18, false);
        balance = text("", 25, true);
        balance.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        add(body, total, 18);
        add(body, balance, 4);
        TextWatcher edits = new TextWatcher() {
            public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            public void onTextChanged(CharSequence s, int start, int before, int count) {}
            public void afterTextChanged(Editable s) { updateBudget(); }
        };
        for (int i = 0; i < FIELDS.length; i++) {
            boolean note = i == FIELDS.length - 1;
            TextView label = text(FIELDS[i], 16, false);
            EditText input = inputs[i] = new EditText(this);
            input.setId(View.generateViewId());
            input.setSaveEnabled(false);
            input.setTextColor(INK);
            input.setHintTextColor(0xff75656b);
            input.setTextSize(18);
            input.setMinHeight(dp(48));
            input.setInputType(note ? InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS : InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
            input.setHint(note ? "Occasion, colors or sizes" : "0.00");
            input.setFilters(new InputFilter[] {new InputFilter.LengthFilter(note ? 500 : 24)});
            input.setText(prefs.getString(FIELDS[i], ""));
            input.addTextChangedListener(edits);
            label.setLabelFor(input.getId());
            add(body, label, 14);
            add(body, input, 0);
        }
        add(body, action("Clear budget and note", false, () ->
            new AlertDialog.Builder(this).setTitle("Clear your budget and note?")
                .setMessage("This removes the estimates and note on this phone. Saved outfits stay as they are.")
                .setNegativeButton("Cancel", null).setPositiveButton("Clear", (dialog, which) -> {
                    for (EditText input : inputs) input.setText("");
                }).show()), 16);
        return scroll(content);
    }

    private void updateBudget() {
        SharedPreferences.Editor edit = prefs.edit();
        long limit = 0, spent = 0;
        boolean valid = true;
        for (int i = 0; i < inputs.length; i++) {
            String value = inputs[i].getText().toString();
            edit.putString(FIELDS[i], value);
            if (i == inputs.length - 1 || value.isEmpty()) continue;
            if (!value.matches("[0-9]{1,7}([.,][0-9]{0,2})?")) {
                valid = false;
                continue;
            }
            long cents = new BigDecimal(value.replace(',', '.')).movePointRight(2).longValueExact();
            if (i == 0) limit = cents;
            else spent += cents;
        }
        edit.apply();
        total.setText(valid ? "Estimated total  " + dollars.format(BigDecimal.valueOf(spent, 2))
            : "Enter up to 7 digits and 2 decimal places.");
        String msg = !valid ? "Check your amounts" : inputs[0].length() == 0 ? "Set an outfit limit"
            : dollars.format(BigDecimal.valueOf(Math.abs(limit - spent), 2)) + (spent > limit ? " over budget" : " left");
        balance.setText(msg);
        homeBalance.setText(inputs[0].length() == 0 ? "Your outfit budget" : "Budget  ·  " + msg);
    }

    private void show(int next) {
        if (next == BUDGET && screen != BUDGET) beforeBudget = screen;
        screen = next;
        View current = getCurrentFocus();
        if (current != null) {
            getSystemService(InputMethodManager.class).hideSoftInputFromWindow(current.getWindowToken(), 0);
            current.clearFocus();
        }
        home.setVisibility(next == HOME ? View.VISIBLE : View.GONE);
        budget.setVisibility(next == BUDGET ? View.VISIBLE : View.GONE);
        if (webPage != null) webPage.setVisibility(next == SHOP ? View.VISIBLE : View.GONE);
        resume.setVisibility(web != null ? View.VISIBLE : View.GONE);
        returnTo.setVisibility(beforeBudget == SHOP && web != null ? View.VISIBLE : View.GONE);
        if (web != null) {
            if (next == SHOP) web.onResume();
            else web.onPause();
        }
        setTitle(next == HOME ? "Vesta" : next == BUDGET ? "Outfit budget" : "Shop with Vesta");
    }

    private void openShop(boolean stylist) {
        if (web == null) {
            LinearLayout panel = column();
            panel.addView(bar(false, true));
            ProgressBar loading = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            panel.addView(loading, FULL, dp(4));
            LinearLayout errors = column();
            errors.setPadding(dp(20), dp(30), dp(20), dp(20));
            TextView trouble = text("Couldn’t reach Vesta. Check your connection and try again.", 21, true);
            add(errors, trouble, 0);
            add(errors, action("Try again", true, () -> openShop(stylistRetry)), 14);
            add(errors, action("Work on my budget", false, () -> show(BUDGET)), 10);
            View offline = scroll(errors);
            offline.setVisibility(View.GONE);
            panel.addView(offline, FULL, FULL);
            web = new ShopView(this, loading, offline);
            panel.addView(web, new LinearLayout.LayoutParams(FULL, 0, 1));
            webPage = panel;
            pages.addView(panel);
        }
        stylistRetry = stylist;
        show(SHOP);
        web.open(stylist);
    }
    private boolean stylistRetry;

    private void back() {
        if (screen == BUDGET) show(beforeBudget);
        else if (screen == SHOP && web != null && web.getVisibility() == View.VISIBLE && web.canGoBack()) web.goBack();
        else if (screen == SHOP) show(HOME);
        else finish();
    }

    @Override public void onBackPressed() { back(); }
    @Override protected void onSaveInstanceState(Bundle state) {
        state.putBoolean("budget", screen == BUDGET);
        super.onSaveInstanceState(state);
    }
    @Override protected void onPause() {
        if (web != null && screen == SHOP) web.onPause();
        super.onPause();
    }
    @Override protected void onResume() {
        super.onResume();
        if (web != null && screen == SHOP) web.onResume();
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (web != null) web.receive(request, result, data);
    }
    @Override protected void onDestroy() {
        if (web != null) {
            ((ViewGroup) web.getParent()).removeView(web);
            web.closeSession();
        }
        CaptureProvider.clear(this);
        super.onDestroy();
    }
}
