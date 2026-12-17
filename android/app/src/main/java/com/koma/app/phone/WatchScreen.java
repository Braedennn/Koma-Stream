package com.koma.app.phone;

import com.koma.app.R;

import android.content.Context;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.ui.CaptionStyleCompat;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.MediaSource;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import androidx.media3.ui.SubtitleView;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Native watch page: hardware-decoded HLS via Media3/ExoPlayer with Koma's own controls. */
@OptIn(markerClass = UnstableApi.class)
public final class WatchScreen implements PhoneApp.Screen {
  private final PhoneApp app;
  private final int animeId;
  private final String route;
  private int epNum;
  private int askedAt;
  private String type;
  private boolean alive = true;

  private JSONObject anime;
  private JSONObject audioCounts;
  private JSONObject stream;
  private int loadSeq = 0;
  private String subChoice = "auto"; // "auto" | "off" | label
  private JSONArray subtitles = new JSONArray();
  private boolean markedWatched = false;
  private boolean pendingAutoplay = false;

  private FrameLayout root;
  private ScrollView page;
  private LinearLayout column;
  private LinearLayout videoBlock;
  private LinearLayout playerHeader;
  private FrameLayout videoFrame;
  private LinearLayout controlsBox;
  private FrameLayout fsHolder;
  private EditText epSearch;
  private LinearLayout episodePanel;
  private RecyclerView epList;
  private EpAdapter epAdapter;
  private final List<JSONObject> episodes = new ArrayList<>();
  private final List<JSONObject> filteredEps = new ArrayList<>();
  private LinearLayout actionsRow;
  private TextView crumbTitle, episodeTab, epCrumb;

  private ExoPlayer player;
  private DefaultTrackSelector trackSelector;
  private PlayerView playerView;
  private ImageView playIcon, bigPlayIcon;
  private ProgressBar spinner;
  private SeekTimeline seekBar;
  private TextView timeView, errorView, playerTitle, playerSub;
  private LinearLayout centerPlay, errorBox, skipChip;
  private TextView skipLabel;
  private LinearLayout subDubPill;
  private TextView subBtn, dubBtn;
  private LinearLayout fullBtn;
  private boolean seeking = false;
  private boolean introSkipped = false, outroSkipped = false;
  private boolean controlsVisible = true;
  private int videoHeightPx;

  private final android.os.Handler ticker = new android.os.Handler(android.os.Looper.getMainLooper());
  private final Runnable tick = new Runnable() {
    @Override public void run() {
      updateProgress();
      if (alive && player != null) ticker.postDelayed(this, 400);
    }
  };
  private final Runnable saveTick = new Runnable() {
    @Override public void run() {
      saveProgress();
      if (alive) ticker.postDelayed(this, 4000);
    }
  };
  private final Runnable hideControls;

  public WatchScreen(PhoneApp app, int animeId, String route) {
    this.app = app;
    this.hideControls = () -> {
      if (alive && app.isFullscreen() && player != null && player.isPlaying()) setControlsVisible(false);
    };
    this.animeId = animeId;
    this.route = route;
    android.net.Uri uri = android.net.Uri.parse(route);
    int ep = 0;
    try { ep = Integer.parseInt(uri.getQueryParameter("ep") == null ? "0" : uri.getQueryParameter("ep")); } catch (Exception ignored) {}
    try { askedAt = Math.max(0, Integer.parseInt(uri.getQueryParameter("t") == null ? "0" : uri.getQueryParameter("t"))); } catch (Exception ignored) {}
    JSONObject progress = app.store.progress(animeId);
    if (ep <= 0) {
      if (progress != null && progress.optInt("ep", 0) > 0) ep = progress.optInt("ep", 1);
      else ep = 1;
    }
    this.epNum = ep;
    this.type = app.store.audioPref();
  }

  @Override public View build() {
    Context c = app.activity;
    app.store.showInContinue(animeId);
    int screenW = c.getResources().getDisplayMetrics().widthPixels;
    videoHeightPx = Math.round(screenW * 9f / 16f);

    root = new FrameLayout(c);
    root.setBackgroundColor(Theme.BG);

    page = app.pageScroll();
    column = new LinearLayout(c);
    column.setOrientation(LinearLayout.VERTICAL);
    column.setPadding(0, 0, 0, Theme.dp(c, 36) + app.bottomInset);
    page.addView(column, new FrameLayout.LayoutParams(-1, -2));
    root.addView(page, new FrameLayout.LayoutParams(-1, -1));

    // Breadcrumb.
    LinearLayout crumbs = Theme.row(c);
    crumbs.setPadding(Theme.dp(c, 16), Theme.dp(c, 12), Theme.dp(c, 16), Theme.dp(c, 8));
    TextView home = Theme.medium(c, "Home", 11.5f, Theme.TEXT2);
    home.setOnClickListener(v -> app.openHome());
    crumbs.addView(home);
    crumbs.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 11, Theme.TEXT2));
    crumbTitle = Theme.medium(c, "…", 11.5f, Theme.TEXT2);
    Theme.single(crumbTitle);
    crumbTitle.setPadding(Theme.dp(c, 4), 0, Theme.dp(c, 4), 0);
    crumbTitle.setOnClickListener(v -> app.openAnime(animeId, null));
    crumbs.addView(crumbTitle, new LinearLayout.LayoutParams(0, -2, 1f));
    crumbs.addView(Theme.iconNoLp(c, R.drawable.ic_k_right, 11, Theme.TEXT2));
    epCrumb = Theme.medium(c, "Episode " + epNum, 11.5f, Theme.TEXT2);
    epCrumb.setPadding(Theme.dp(c, 4), 0, 0, 0);
    crumbs.addView(epCrumb);
    column.addView(crumbs, new LinearLayout.LayoutParams(-1, -2));

    // Mode pills: Episode / Trailer.
    LinearLayout modes = Theme.row(c);
    modes.setPadding(Theme.dp(c, 16), 0, Theme.dp(c, 16), Theme.dp(c, 10));
    LinearLayout epPill = Theme.row(c);
    epPill.setBackground(Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
    epPill.setPadding(Theme.dp(c, 12), Theme.dp(c, 7), Theme.dp(c, 12), Theme.dp(c, 7));
    epPill.addView(Theme.iconNoLp(c, R.drawable.ic_k_tv, 13, Theme.TEXT));
    episodeTab = Theme.bold(c, " Episode " + epNum, 12.5f, Theme.TEXT);
    epPill.addView(episodeTab);
    modes.addView(epPill);
    modes.addView(Theme.hspacer(c, 8));
    LinearLayout trPill = Theme.row(c);
    trPill.setBackground(Theme.roundStroke(Theme.BG1, 999, Theme.LINE, 1, c));
    trPill.setPadding(Theme.dp(c, 12), Theme.dp(c, 7), Theme.dp(c, 12), Theme.dp(c, 7));
    trPill.addView(Theme.iconNoLp(c, R.drawable.ic_k_film, 13, Theme.TEXT2));
    trPill.addView(Theme.medium(c, " Trailer", 12.5f, Theme.TEXT2));
    trPill.setOnClickListener(v -> {
      JSONObject tr = anime == null ? null : anime.optJSONObject("trailer");
      if (tr != null && "youtube".equals(tr.optString("site")) && !tr.optString("id", "").isEmpty()) {
        app.openExternal("https://www.youtube.com/watch?v=" + tr.optString("id"));
      } else app.toast("No trailer for this title.");
    });
    modes.addView(trPill);
    column.addView(modes, new LinearLayout.LayoutParams(-1, -2));

    // Player card: title header, video frame, controls (which relocate in fullscreen).
    videoBlock = new LinearLayout(c);
    videoBlock.setOrientation(LinearLayout.VERTICAL);
    videoBlock.setBackground(Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
    Theme.roundClip(videoBlock, 14, c);

    playerHeader = new LinearLayout(c);
    playerHeader.setOrientation(LinearLayout.VERTICAL);
    playerHeader.setPadding(Theme.dp(c, 12), Theme.dp(c, 10), Theme.dp(c, 12), Theme.dp(c, 8));
    playerTitle = Theme.bold(c, "Loading…", 13.5f, Theme.TEXT);
    Theme.single(playerTitle);
    playerHeader.addView(playerTitle);
    playerSub = Theme.medium(c, "", 11.5f, Theme.TEXT2);
    Theme.single(playerSub);
    playerSub.setPadding(0, Theme.dp(c, 3), 0, 0);
    playerHeader.addView(playerSub);
    videoBlock.addView(playerHeader, new LinearLayout.LayoutParams(-1, -2));

    videoFrame = new FrameLayout(c);
    videoFrame.setBackgroundColor(Color.BLACK);
    videoFrame.setLayoutParams(new LinearLayout.LayoutParams(-1, videoHeightPx));
    playerView = new PlayerView(c);
    playerView.setUseController(false);
    playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
    playerView.setShutterBackgroundColor(Color.BLACK);
    videoFrame.addView(playerView, new FrameLayout.LayoutParams(-1, -1));

    // Buffering spinner.
    spinner = new ProgressBar(c);
    spinner.setVisibility(View.GONE);
    videoFrame.addView(spinner, new FrameLayout.LayoutParams(Theme.dp(c, 34), Theme.dp(c, 34), Gravity.CENTER));

    // Center play button.
    centerPlay = new LinearLayout(c);
    centerPlay.setGravity(Gravity.CENTER);
    centerPlay.setBackground(Theme.circle(0x99000000, c));
    bigPlayIcon = Theme.iconNoLp(c, R.drawable.ic_k_play, 22, Theme.TEXT);
    centerPlay.addView(bigPlayIcon);
    centerPlay.setVisibility(View.GONE);
    videoFrame.addView(centerPlay, new FrameLayout.LayoutParams(Theme.dp(c, 56), Theme.dp(c, 56), Gravity.CENTER));
    centerPlay.setOnClickListener(v -> togglePlay());

    // Error overlay.
    errorBox = new LinearLayout(c);
    errorBox.setOrientation(LinearLayout.VERTICAL);
    errorBox.setGravity(Gravity.CENTER);
    errorBox.setPadding(Theme.dp(c, 20), Theme.dp(c, 20), Theme.dp(c, 20), Theme.dp(c, 20));
    errorBox.setBackgroundColor(0xE6000000);
    errorView = Theme.medium(c, "", 12.5f, Theme.TEXT);
    errorView.setGravity(Gravity.CENTER);
    errorBox.addView(errorView);
    LinearLayout retryWrap = new LinearLayout(c);
    retryWrap.setGravity(Gravity.CENTER);
    retryWrap.setPadding(0, Theme.dp(c, 10), 0, 0);
    retryWrap.addView(Theme.button(c, "Try again", R.drawable.ic_k_reload, true, true, 0, v -> loadStream(false)));
    errorBox.addView(retryWrap);
    errorBox.setVisibility(View.GONE);
    videoFrame.addView(errorBox, new FrameLayout.LayoutParams(-1, -1));

    // Skip chip (intro/outro/next).
    skipChip = new LinearLayout(c);
    skipChip.setGravity(Gravity.CENTER);
    skipChip.setBackground(Theme.round(Theme.TEXT, 999, c));
    skipChip.setPadding(Theme.dp(c, 12), Theme.dp(c, 7), Theme.dp(c, 12), Theme.dp(c, 7));
    skipLabel = Theme.bold(c, "Skip intro", 12f, Theme.PRIMARY_FG);
    skipChip.addView(skipLabel);
    skipChip.setVisibility(View.GONE);
    FrameLayout.LayoutParams skipLp = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.RIGHT);
    skipLp.setMargins(0, 0, Theme.dp(c, 10), Theme.dp(c, 60));
    videoFrame.addView(skipChip, skipLp);
    skipChip.setOnClickListener(v -> onSkipChip());

    buildControls();
    videoBlock.addView(videoFrame);
    videoBlock.addView(controlsBox);

    LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(-1, -2);
    blp.setMargins(Theme.dp(c, 16), 0, Theme.dp(c, 16), 0);
    column.addView(videoBlock, blp);

    videoFrame.setOnClickListener(v -> {
      if (app.isFullscreen()) setControlsVisible(!controlsVisible);
      else togglePlay();
    });

    buildBelowPlayer();

    // Fullscreen holder lives above the page.
    fsHolder = new FrameLayout(c);
    fsHolder.setBackgroundColor(Color.BLACK);
    fsHolder.setVisibility(View.GONE);
    root.addView(fsHolder, new FrameLayout.LayoutParams(-1, -1));

    initPlayer();
    loadStream(false);
    loadAnime();
    return root;
  }

  private void buildControls() {
    Context c = app.activity;
    controlsBox = new LinearLayout(c);
    controlsBox.setOrientation(LinearLayout.VERTICAL);
    controlsBox.setBackgroundColor(Color.BLACK);
    controlsBox.setPadding(Theme.dp(c, 8), Theme.dp(c, 2), Theme.dp(c, 8), Theme.dp(c, 8));

    seekBar = new SeekTimeline(c);
    seekBar.setPadding(0, 0, 0, 0);
    controlsBox.addView(seekBar, new LinearLayout.LayoutParams(-1, Theme.dp(c, 24)));
    seekBar.setListener(new SeekTimeline.Listener() {
      @Override public void onSeekStart() { seeking = true; }
      @Override public void onSeek(float fraction) {
        if (player != null && player.getDuration() > 0) {
          long dur = player.getDuration();
          timeView.setText(fmt(Math.round(fraction * dur / 1000)) + "  " + fmt(dur / 1000));
        }
      }
      @Override public void onSeekEnd(float fraction) {
        seeking = false;
        if (player != null && player.getDuration() > 0) {
          player.seekTo(Math.round(fraction * player.getDuration()));
          introSkipped = false; outroSkipped = false;
        }
      }
    });

    LinearLayout transport = Theme.row(c);
    transport.setPadding(0, Theme.dp(c, 2), 0, 0);
    Theme.FrameIcon play = Theme.iconButton(c, R.drawable.ic_k_pause, 34, 18, 0, 0, Theme.TEXT, v -> togglePlay());
    playIcon = (ImageView) play.getChildAt(0);
    transport.addView(play);
    transport.addView(Theme.iconButton(c, R.drawable.ic_k_prev, 34, 16, 0, 0, Theme.TEXT, v -> loadEpisode(epNum - 1)));
    transport.addView(Theme.iconButton(c, R.drawable.ic_k_next, 34, 16, 0, 0, Theme.TEXT, v -> loadEpisode(epNum + 1)));
    timeView = Theme.medium(c, "0:00", 11.5f, Theme.TEXT2);
    timeView.setPadding(Theme.dp(c, 6), 0, 0, 0);
    Theme.single(timeView);
    transport.addView(timeView, new LinearLayout.LayoutParams(0, -2, 1f));
    transport.addView(Theme.iconButton(c, R.drawable.ic_k_full, 34, 17, 0, 0, Theme.TEXT, v -> toggleFullscreen()));
    controlsBox.addView(transport, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout options = Theme.row(c);
    options.setPadding(0, Theme.dp(c, 2), 0, 0);
    subDubPill = Theme.row(c);
    subDubPill.setBackground(Theme.roundStroke(Theme.BG2, 999, 0x22F8F8F8, 1, c));
    subDubPill.setPadding(Theme.dp(c, 3), Theme.dp(c, 3), Theme.dp(c, 3), Theme.dp(c, 3));
    subBtn = Theme.bold(c, "SUB", 11f, Theme.PRIMARY_FG);
    subBtn.setPadding(Theme.dp(c, 10), Theme.dp(c, 5), Theme.dp(c, 10), Theme.dp(c, 5));
    subBtn.setBackground(Theme.round(Theme.TEXT, 999, c));
    subBtn.setOnClickListener(v -> switchAudio("sub"));
    dubBtn = Theme.bold(c, "DUB", 11f, Theme.TEXT2);
    dubBtn.setPadding(Theme.dp(c, 10), Theme.dp(c, 5), Theme.dp(c, 10), Theme.dp(c, 5));
    dubBtn.setOnClickListener(v -> switchAudio("dub"));
    subDubPill.addView(subBtn);
    subDubPill.addView(dubBtn);
    options.addView(subDubPill);
    options.addView(Theme.hspacer(c, 6));
    options.addView(Theme.iconButton(c, R.drawable.ic_k_cc, 34, 17, 0, 0, Theme.TEXT, v -> chooseSubtitle()));
    options.addView(Theme.iconButton(c, R.drawable.ic_k_gear, 34, 17, 0, 0, Theme.TEXT, v -> choosePlaybackSettings()));
    options.addView(Theme.hspacer(c, 6));
    controlsBox.addView(options, new LinearLayout.LayoutParams(-1, -2));

    updateAudioPill();
  }

  private void buildBelowPlayer() {
    Context c = app.activity;
    actionsRow = Theme.row(c);
    LinearLayout.LayoutParams arlp = new LinearLayout.LayoutParams(-1, -2);
    arlp.setMargins(Theme.dp(c, 16), Theme.dp(c, 10), Theme.dp(c, 16), 0);
    column.addView(actionsRow, arlp);

    LinearLayout tog = Theme.row(c);
    LinearLayout.LayoutParams tlp = new LinearLayout.LayoutParams(-1, -2);
    tlp.setMargins(Theme.dp(c, 16), Theme.dp(c, 8), Theme.dp(c, 16), 0);
    LinearLayout together = Theme.button(c, "Watch together", R.drawable.ic_k_users, false, true, 1f,
        v -> app.toast("Watch together is available in the web settings."));
    tog.addView(together);
    tog.addView(Theme.hspacer(c, 8));
    tog.addView(toggleButton(R.drawable.ic_k_next, app.store.autoNext(), v -> {
      boolean next = !app.store.autoNext();
      app.store.setAutoNext(next);
      app.toast(next ? "Autoplay on" : "Autoplay off");
      buildBelowPlayerToggles();
    }));
    tog.addView(Theme.hspacer(c, 6));
    tog.addView(toggleButton(R.drawable.ic_k_skip, app.store.autoSkipIntro(), v -> {
      boolean next = !app.store.autoSkipIntro();
      app.store.setAutoSkipIntro(next);
      app.toast(next ? "Skip intro on" : "Skip intro off");
      buildBelowPlayerToggles();
    }));
    toggleRow = tog;
    column.addView(tog, tlp);

    // Episodes panel.
    episodePanel = new LinearLayout(c);
    episodePanel.setOrientation(LinearLayout.VERTICAL);
    episodePanel.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    episodePanel.setPadding(Theme.dp(c, 12), Theme.dp(c, 12), Theme.dp(c, 12), Theme.dp(c, 12));
    LinearLayout.LayoutParams eplp = new LinearLayout.LayoutParams(-1, -2);
    eplp.setMargins(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), 0);
    column.addView(episodePanel, eplp);

    LinearLayout epHead = Theme.row(c);
    epHead.addView(Theme.bold(c, "Episodes", 16f, Theme.TEXT));
    columnEpSummary = Theme.medium(c, "", 11.5f, Theme.TEXT2);
    columnEpSummary.setPadding(Theme.dp(c, 8), Theme.dp(c, 2), 0, 0);
    epHead.addView(columnEpSummary, new LinearLayout.LayoutParams(0, -2, 1f));
    episodePanel.addView(epHead);
    epProgressTrack = new View(c);
    epProgressTrack.setBackgroundColor(0x33F8F8F8);
    LinearLayout.LayoutParams eptlp = new LinearLayout.LayoutParams(-1, Theme.dp(c, 4));
    eptlp.setMargins(0, Theme.dp(c, 8), 0, 0);
    episodePanel.addView(epProgressTrack, eptlp);
    epProgressFill = new View(c);
    epProgressFill.setBackgroundColor(Theme.TEXT);
    epProgressFill.setLayoutParams(new LinearLayout.LayoutParams(0, Theme.dp(c, 4)));
    LinearLayout trackWrap = new LinearLayout(c);
    trackWrap.setPadding(0, 0, 0, Theme.dp(c, 8));
    trackWrap.addView(epProgressFill);
    episodePanel.addView(trackWrap, new LinearLayout.LayoutParams(-1, -2));

    LinearLayout epSearchBox = Theme.row(c);
    epSearchBox.setBackground(Theme.roundStroke(Theme.BG2, 10, Theme.LINE, 1, c));
    epSearchBox.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 8), 0);
    epSearchBox.setLayoutParams(new LinearLayout.LayoutParams(-1, Theme.dp(c, 40)));
    epSearchBox.addView(Theme.iconNoLp(c, R.drawable.ic_k_search, 14, Theme.TEXT2));
    epSearch = new EditText(c);
    epSearch.setBackground(null);
    epSearch.setHint("Find episode by number or title");
    epSearch.setHintTextColor(Theme.TEXT2);
    epSearch.setTextColor(Theme.TEXT);
    epSearch.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
    epSearch.setSingleLine(true);
    epSearch.setInputType(InputType.TYPE_CLASS_TEXT);
    epSearch.setPadding(Theme.dp(c, 8), 0, Theme.dp(c, 8), 0);
    epSearchBox.addView(epSearch, new LinearLayout.LayoutParams(0, -1, 1f));
    episodePanel.addView(epSearchBox, new LinearLayout.LayoutParams(-1, -2));
    epSearch.addTextChangedListener(new TextWatcher() {
      @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
      @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
      @Override public void afterTextChanged(Editable s) { filterEpisodes(); }
    });

    epList = new RecyclerView(c);
    epList.setLayoutManager(new LinearLayoutManager(c));
    epList.setNestedScrollingEnabled(true);
    epList.setVerticalScrollBarEnabled(false);
    epList.setPadding(0, Theme.dp(c, 8), 0, 0);
    epList.setClipToPadding(false);
    epAdapter = new EpAdapter();
    epList.setAdapter(epAdapter);
    LinearLayout.LayoutParams ellp = new LinearLayout.LayoutParams(-1, Theme.dp(c, 330));
    episodePanel.addView(epList, ellp);

    // Details panel.
    detailsPanel = new LinearLayout(c);
    detailsPanel.setOrientation(LinearLayout.VERTICAL);
    detailsPanel.setBackground(Theme.roundStroke(Theme.BG1, 16, Theme.LINE, 1, c));
    detailsPanel.setPadding(Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14), Theme.dp(c, 14));
    LinearLayout.LayoutParams dlp = new LinearLayout.LayoutParams(-1, -2);
    dlp.setMargins(Theme.dp(c, 16), Theme.dp(c, 14), Theme.dp(c, 16), 0);
    column.addView(detailsPanel, dlp);
  }

  private LinearLayout toggleRow, columnEpSummaryView;
  private TextView columnEpSummary;
  private View epProgressTrack, epProgressFill;
  private LinearLayout detailsPanel;

  private void buildBelowPlayerToggles() {
    // Rebuild the toggle row in place so the icons reflect the stored state.
    if (toggleRow == null || toggleRow.getParent() == null) return;
    ViewGroup parent = (ViewGroup) toggleRow.getParent();
    int index = parent.indexOfChild(toggleRow);
    Context c = app.activity;
    LinearLayout row = Theme.row(c);
    row.addView(Theme.button(c, "Watch together", R.drawable.ic_k_users, false, true, 1f,
        v -> app.toast("Watch together is available in the web settings.")));
    row.addView(Theme.hspacer(c, 8));
    row.addView(toggleButton(R.drawable.ic_k_next, app.store.autoNext(), v -> {
      boolean next = !app.store.autoNext();
      app.store.setAutoNext(next);
      app.toast(next ? "Autoplay on" : "Autoplay off");
      buildBelowPlayerToggles();
    }));
    row.addView(Theme.hspacer(c, 6));
    row.addView(toggleButton(R.drawable.ic_k_skip, app.store.autoSkipIntro(), v -> {
      boolean next = !app.store.autoSkipIntro();
      app.store.setAutoSkipIntro(next);
      app.toast(next ? "Skip intro on" : "Skip intro off");
      buildBelowPlayerToggles();
    }));
    parent.removeViewAt(index);
    parent.addView(row, index, toggleRow.getLayoutParams());
    toggleRow = row;
  }

  private LinearLayout toggleButton(int iconRes, boolean on, View.OnClickListener click) {
    Context c = app.activity;
    LinearLayout b = Theme.row(c);
    b.setBackground(on ? Theme.round(Theme.TEXT, 999, c) : Theme.roundStroke(0x14F8F8F8, 999, Theme.LINE, 1, c));
    b.setPadding(Theme.dp(c, 11), 0, Theme.dp(c, 11), 0);
    b.setLayoutParams(new LinearLayout.LayoutParams(-2, Theme.dp(c, 34)));
    b.addView(Theme.iconNoLp(c, iconRes, 15, on ? Theme.PRIMARY_FG : Theme.TEXT));
    b.setOnClickListener(click);
    return b;
  }

  private void initPlayer() {
    Context c = app.activity;
    trackSelector = new DefaultTrackSelector(c);
    player = new ExoPlayer.Builder(c).setTrackSelector(trackSelector).build();
    player.setAudioAttributes(new AudioAttributes.Builder()
        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).setUsage(C.USAGE_MEDIA).build(), true);
    player.setHandleAudioBecomingNoisy(true);
    playerView.setPlayer(player);
    applyCaptionStyle();
    player.addListener(new Player.Listener() {
      @Override public void onPlaybackStateChanged(int state) {
        if (!alive) return;
        if (state == Player.STATE_BUFFERING) spinner.setVisibility(View.VISIBLE);
        else spinner.setVisibility(View.GONE);
        if (state == Player.STATE_READY) {
          errorBox.setVisibility(View.GONE);
          applySubtitleSelection();
          updateProgress();
        }
        if (state == Player.STATE_ENDED) onEnded();
        updateTransport();
      }
      @Override public void onIsPlayingChanged(boolean playing) {
        if (!alive) return;
        updateTransport();
        if (playing) {
          ticker.removeCallbacks(hideControls);
          if (app.isFullscreen()) ticker.postDelayed(hideControls, 4000);
        } else {
          ticker.removeCallbacks(hideControls);
          if (app.isFullscreen()) setControlsVisible(true);
        }
      }
      @Override public void onPlayerError(@NonNull PlaybackException error) {
        if (!alive) return;
        showError(friendlyError(error));
      }
      @Override public void onTracksChanged(@NonNull Tracks tracks) {
        if (alive) applySubtitleSelection();
      }
    });
    ticker.post(tick);
    ticker.postDelayed(saveTick, 4000);
  }

  private void applyCaptionStyle() {
    SubtitleView sv = playerView.getSubtitleView();
    if (sv == null) return;
    sv.setApplyEmbeddedStyles(false);
    int fg = app.store.ccColor();
    int bg = app.store.ccBackground() ? 0xB3000000 : 0x00000000;
    CaptionStyleCompat style = new CaptionStyleCompat(fg, bg, 0x00000000,
        CaptionStyleCompat.EDGE_TYPE_OUTLINE, 0xFF000000, Typeface.create("sans-serif", Typeface.BOLD));
    sv.setStyle(style);
    float[] sizes = {14f, 17f, 21f, 26f};
    int idx = Math.max(0, Math.min(sizes.length - 1, app.store.ccSize()));
    sv.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, sizes[idx]);
    sv.setBottomPaddingFraction(app.store.ccTop() ? 0.82f : 0.07f);
  }

  private void updateTransport() {
    if (!alive || player == null) return;
    boolean playing = player.isPlaying() || player.getPlayWhenReady() && player.getPlaybackState() == Player.STATE_READY;
    boolean hasError = player.getPlaybackState() == Player.STATE_IDLE && stream == null;
    setIcon(playIcon, playing ? R.drawable.ic_k_pause : R.drawable.ic_k_play);
    if (!hasError && player.getPlaybackState() != Player.STATE_BUFFERING) {
      boolean showBig = !playing && player.getPlaybackState() != Player.STATE_ENDED && errorBox.getVisibility() != View.VISIBLE;
      centerPlay.setVisibility(showBig ? View.VISIBLE : View.GONE);
      setIcon(bigPlayIcon, R.drawable.ic_k_play);
    } else {
      centerPlay.setVisibility(View.GONE);
    }
    updateSkipChip();
  }

  private void setIcon(ImageView icon, int res) {
    if (icon == null) return;
    if (!(icon.getTag() instanceof Integer) || ((Integer) icon.getTag()) != res) {
      icon.setImageResource(res);
      icon.setTag(res);
    }
  }

  private void togglePlay() {
    if (player == null || stream == null) return;
    if (player.getPlaybackState() == Player.STATE_ENDED) {
      player.seekTo(0);
      player.setPlayWhenReady(true);
    } else {
      player.setPlayWhenReady(!player.getPlayWhenReady());
    }
  }

  private void loadAnime() {
    app.api.get("/api/anime/" + animeId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || !(value instanceof JSONObject)) return;
        anime = (JSONObject) value;
        String title = Media.name(anime);
        crumbTitle.setText(title);
        playerTitle.setText(title);
        renderActions();
        fillDetails();
        loadEpisodeList();
      }
      @Override public void fail(String message) {}
    });
    app.api.get("/api/audio?ids=" + animeId, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          audioCounts = ((JSONObject) value).optJSONObject("counts");
          if (audioCounts != null) audioCounts = audioCounts.optJSONObject(String.valueOf(animeId));
          if (alive) updateAudioPill();
        }
      }
      @Override public void fail(String message) {}
    });
  }

  private String watchPath(int ep, String audioType) {
    StringBuilder sb = new StringBuilder("/api/stream/watch?source=anikoto&fallback=animeheaven");
    sb.append("&anilistId=").append(animeId).append("&ep=").append(ep).append("&type=").append(audioType);
    if ("dub".equals(audioType)) sb.append("&dubLang=en");
    return sb.toString();
  }

  private void loadStream(boolean fresh) {
    if (player == null) return;
    final int seq = ++loadSeq;
    final int ep = epNum;
    final String audioType = type;
    errorBox.setVisibility(View.GONE);
    spinner.setVisibility(View.VISIBLE);
    centerPlay.setVisibility(View.GONE);
    saveProgress();
    markedWatched = false;
    introSkipped = false;
    outroSkipped = false;
    stream = null;
    player.stop();
    player.clearMediaItems();
    app.api.get(watchPath(ep, audioType) + (fresh ? "&fresh=1" : ""), 65000, new Api.Cb() {
      @Override public void ok(Object value) {
        if (!alive || seq != loadSeq) return;
        if (!(value instanceof JSONObject)) { showError("The streaming server gave an unexpected answer."); return; }
        JSONObject r = (JSONObject) value;
        if (!epStillCurrent(ep)) return;
        stream = r;
        JSONObject sub = r.optJSONObject("intro"), out = r.optJSONObject("outro");
        subtitles = r.optJSONArray("subtitles");
        if (subtitles == null) subtitles = new JSONArray();
        String mode = r.optString("playbackMode", "hls");
        String hls = r.optString("hlsProxyUrl", "");
        if (hls.isEmpty()) hls = r.optString("m3u8", "");
        if (r.optBoolean("iframeOnly", false) || hls.isEmpty()) {
          showError("This source only offers an embedded player that Koma can't play natively yet. Try again or choose another server.");
          return;
        }
        preparePlayer(app.abs(hls), r, ep);
      }
      @Override public void fail(String message) {
        if (!alive || seq != loadSeq) return;
        showError(message == null || message.isEmpty() ? "Couldn't get a stream for this episode." : message);
      }
    });
  }

  private boolean epStillCurrent(int ep) { return ep == epNum; }

  private void preparePlayer(String hlsUrl, JSONObject r, int ep) {
    Context c = app.activity;
    try {
      DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
          .setConnectTimeoutMs(20000).setReadTimeoutMs(30000).setAllowCrossProtocolRedirects(true)
          .setUserAgent("Mozilla/5.0 (Linux; Android) Koma");
      DefaultDataSource.Factory data = new DefaultDataSource.Factory(c, http);
      MediaItem.Builder item = new MediaItem.Builder().setUri(hlsUrl).setMimeType(MimeTypes.APPLICATION_M3U8);
      List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>();
      if (subtitles.length() > 0) {
        for (int i = 0; i < subtitles.length(); i++) {
          JSONObject sub = subtitles.optJSONObject(i);
          if (sub == null) continue;
          String url = sub.optString("url", "");
          if (url.isEmpty()) continue;
          String label = sub.optString("lang", "Subtitle " + (i + 1));
          String code = langCode(label);
          subs.add(new MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(app.abs(url)))
              .setMimeType(MimeTypes.TEXT_VTT)
              .setLanguage(code)
              .setLabel(label)
              .setId("koma-sub-" + i)
              .setSelectionFlags(i == 0 ? C.SELECTION_FLAG_DEFAULT : 0)
              .build());
        }
      }
      if (!subs.isEmpty()) item.setSubtitleConfigurations(subs);
      long startMs = 0;
      JSONObject progress = app.store.progress(animeId);
      if (askedAt > 15) startMs = askedAt * 1000L;
      else if (progress != null && progress.optInt("ep", 0) == ep && progress.optDouble("t", 0) > 15)
        startMs = Math.round(progress.optDouble("t", 0) * 1000);
      if (startMs > 0) pendingResume = startMs;
      askedAt = 0;
      MediaSource source = new DefaultMediaSourceFactory(data).createMediaSource(item.build());
      player.setMediaSource(source, startMs);
      player.prepare();
      player.setPlayWhenReady(true);
      errorBox.setVisibility(View.GONE);
      intro = r.optJSONObject("intro");
      outro = r.optJSONObject("outro");
      String epTitle = currentEpisodeTitle();
      if (anime != null) playerSub.setText("E" + ep + (epTitle.isEmpty() ? "" : " · " + epTitle));
      episodeTab.setText(" Episode " + ep);
      updateTransport();
    } catch (Exception e) {
      showError("Couldn't open this stream: " + e.getMessage());
    }
  }

  private long pendingResume = 0;
  private JSONObject intro, outro;

  private static String langCode(String label) {
    String l = label.toLowerCase(Locale.US);
    if (l.startsWith("english")) return "en";
    if (l.startsWith("portuguese")) return "pt";
    if (l.startsWith("spanish")) return "es";
    if (l.startsWith("french")) return "fr";
    if (l.startsWith("german")) return "de";
    if (l.startsWith("italian")) return "it";
    if (l.startsWith("russian")) return "ru";
    if (l.startsWith("arabic")) return "ar";
    if (l.startsWith("hindi")) return "hi";
    if (l.startsWith("chinese")) return "zh";
    if (l.startsWith("turkish")) return "tr";
    if (l.startsWith("polish")) return "pl";
    if (l.startsWith("indonesian")) return "id";
    if (l.startsWith("thai")) return "th";
    if (l.startsWith("japanese")) return "ja";
    return "en";
  }

  private String chosenSubLabel() {
    if (subtitles.length() == 0 || "off".equals(subChoice)) return "";
    if ("auto".equals(subChoice)) {
      for (int i = 0; i < subtitles.length(); i++) {
        JSONObject s = subtitles.optJSONObject(i);
        if (s != null && s.optBoolean("default", false)) return s.optString("lang", "");
      }
      JSONObject first = subtitles.optJSONObject(0);
      return first == null ? "" : first.optString("lang", "");
    }
    return subChoice;
  }

  private void applySubtitleSelection() {
    if (player == null || subtitles.length() == 0) return;
    String label = chosenSubLabel();
    try {
      TrackSelectionParameters.Builder b = player.getTrackSelectionParameters().buildUpon();
      b.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, label.isEmpty());
      if (!label.isEmpty()) {
        boolean found = false;
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
          if (group.getType() != C.TRACK_TYPE_TEXT) continue;
          if (group.length == 0) continue;
          Format f = group.getTrackFormat(0);
          if (label.equals(f.label)) {
            b.setOverrideForType(new TrackSelectionOverride(group.getMediaTrackGroup(), 0));
            found = true;
            break;
          }
        }
        if (!found) b.clearOverridesOfType(C.TRACK_TYPE_TEXT);
        b.setPreferredTextLanguage(langCode(label));
        b.setSelectUndeterminedTextLanguage(true);
      }
      player.setTrackSelectionParameters(b.build());
    } catch (Exception ignored) {}
  }

  private void chooseSubtitle() {
    if (subtitles.length() == 0) { app.toast("No subtitles for this episode."); return; }
    List<String> opts = new ArrayList<>();
    opts.add("Off");
    String current = chosenSubLabel();
    int selected = "off".equals(subChoice) ? 0 : 0;
    for (int i = 0; i < subtitles.length(); i++) {
      JSONObject s = subtitles.optJSONObject(i);
      String label = s == null ? "" : s.optString("lang", "Subtitle " + (i + 1));
      opts.add(label);
      if (!current.isEmpty() && current.equals(label)) selected = i + 1;
    }
    app.choose("Subtitles", opts, selected, i -> {
      subChoice = i == 0 ? "off" : opts.get(i);
      applySubtitleSelection();
      app.toast(i == 0 ? "Subtitles off" : "Subtitles: " + opts.get(i));
    });
  }

  private void choosePlaybackSettings() {
    List<String> opts = new ArrayList<>();
    opts.add("Reload stream (fresh link)");
    opts.add("This episode failed - try another server");
    opts.add("Subtitles: " + ("off".equals(subChoice) ? "Off" : chosenSubLabel().isEmpty() ? "Automatic" : chosenSubLabel()));
    app.choose("Player", opts, -1, i -> {
      if (i == 0) { loadStream(true); app.toast("Reloading stream…"); }
      else if (i == 1) { loadStream(true); app.toast("Trying again…"); }
      else chooseSubtitle();
    });
  }

  private void switchAudio(String next) {
    if (next.equals(type)) return;
    Media.Audio aud = audioCounts == null ? new Media.Audio(0, 0)
        : new Media.Audio(audioCounts.optInt("sub", 0), audioCounts.optInt("dub", 0));
    if ("dub".equals(next) && aud.dub == 0 && audioCounts != null) {
      app.toast("No English dub for this title.");
      return;
    }
    long pos = player == null ? 0 : Math.max(0, player.getCurrentPosition() / 1000);
    type = next;
    app.store.setAudioPref(next);
    updateAudioPill();
    if (pos > 0) askedAt = (int) pos;
    else askedAt = 0;
    loadStream(false);
  }

  private void updateAudioPill() {
    if (subBtn == null) return;
    Media.Audio aud = audioCounts == null ? new Media.Audio(0, 0)
        : new Media.Audio(audioCounts.optInt("sub", 0), audioCounts.optInt("dub", 0));
    subBtn.setText(aud.sub > 0 ? "SUB " + aud.sub : "SUB");
    dubBtn.setText(aud.dub > 0 ? "DUB " + aud.dub : "DUB");
    boolean sub = "sub".equals(type);
    subBtn.setTextColor(sub ? Theme.PRIMARY_FG : Theme.TEXT2);
    subBtn.setBackground(sub ? Theme.round(Theme.TEXT, 999, app.activity) : null);
    dubBtn.setTextColor(!sub ? Theme.PRIMARY_FG : Theme.TEXT2);
    dubBtn.setBackground(!sub ? Theme.round(Theme.TEXT, 999, app.activity) : null);
    dubBtn.setAlpha(audioCounts != null && aud.dub == 0 ? 0.45f : 1f);
  }

  private void loadEpisode(int ep) {
    if (ep <= 0) { app.toast("This is the first episode."); return; }
    if (!episodes.isEmpty()) {
      boolean exists = false;
      for (JSONObject e : episodes) if (e.optInt("n", -1) == ep) { exists = true; if (e.optBoolean("later", false)) { app.toast("This episode hasn't aired yet."); return; } break; }
      if (!exists && ep > episodes.size()) { app.toast("No more episodes."); return; }
    }
    saveProgress();
    epNum = ep;
    askedAt = 0;
    epCrumb.setText("Episode " + epNum);
    updateActions();
    epSearch.setText("");
    filterEpisodes();
    scrollEpListToCurrent();
    loadStream(false);
  }

  private void renderActions() {
    if (actionsRow == null) return;
    actionsRow.removeAllViews();
    Context c = app.activity;
    boolean hasPrev = epNum > 1;
    boolean hasNext = hasNextEpisode();
    LinearLayout prev = Theme.button(c, "Previous", R.drawable.ic_k_prev, false, false, 1f, v -> loadEpisode(epNum - 1));
    prev.setAlpha(hasPrev ? 1f : 0.4f);
    if (!hasPrev) prev.setOnClickListener(null);
    actionsRow.addView(prev);
    actionsRow.addView(Theme.hspacer(c, 8));
    LinearLayout next = Theme.button(c, "Next episode", R.drawable.ic_k_next, true, false, 1f, v -> loadEpisode(epNum + 1));
    next.setAlpha(hasNext ? 1f : 0.4f);
    if (!hasNext) next.setOnClickListener(null);
    actionsRow.addView(next);
    if (anime != null) {
      String epTitle = currentEpisodeTitle();
      playerTitle.setText(Media.name(anime));
      playerSub.setText("E" + epNum + (epTitle.isEmpty() ? "" : " · " + epTitle));
    }
  }

  private void updateActions() { renderActions(); }

  private boolean hasNextEpisode() {
    if (!episodes.isEmpty()) {
      for (JSONObject e : episodes) if (e.optInt("n", -1) == epNum + 1) return !e.optBoolean("later", false);
      return false;
    }
    if (anime == null) return true;
    int aired = Media.airedCount(anime);
    return aired == 0 || epNum < aired;
  }

  private String currentEpisodeTitle() {
    for (JSONObject e : episodes) if (e.optInt("n", -1) == epNum) {
      String t = e.optString("title", "");
      return "null".equals(t) ? "" : t;
    }
    return "";
  }

  private void loadEpisodeList() {
    if (anime == null) return;
    final int[] pending = {3};
    final JSONArray source = new JSONArray();
    final JSONArray[] scheduleArr = {new JSONArray()};
    final int[] offset = {0};
    Runnable done = () -> {
      if (--pending[0] != 0 || !alive) return;
      buildEpisodes(source, scheduleArr[0], offset[0]);
    };
    app.api.get("/api/stream/episodes?anilistId=" + animeId + "&source=anikoto", 60000, new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONObject d = (JSONObject) value;
          JSONArray eps = d.optJSONArray("episodes");
          if (eps != null) for (int i = 0; i < eps.length(); i++) source.put(eps.opt(i));
          offset[0] = d.optInt("offset", 0);
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    app.api.get("/api/anime/" + animeId + "/episodes?page=1", new Api.Cb() {
      @Override public void ok(Object value) {
        if (value instanceof JSONObject) {
          JSONArray nodes = ((JSONObject) value).optJSONArray("nodes");
          if (nodes != null) scheduleArr[0] = nodes;
        }
        done.run();
      }
      @Override public void fail(String message) { done.run(); }
    });
    pending[0] = 2;
    buildImmediateEpisodes();
    done.run();
  }

  private void buildImmediateEpisodes() {
    try {
      JSONObject show = new JSONObject();
      for (String k : new String[]{"streamingEpisodes", "description", "episodes", "nextAiringEpisode", "format", "status"}) {
        if (anime.has(k) && !anime.isNull(k)) show.put(k, anime.opt(k));
      }
      JSONObject input = new JSONObject();
      input.put("show", show);
      input.put("schedule", new JSONArray());
      input.put("source", new JSONArray());
      input.put("offset", 0);
      String raw = com.koma.app.KomaCore.episodeIndex(input.toString());
      JSONArray arr = raw == null ? null : new JSONArray(raw);
      applyEpisodeList(arr == null ? new ArrayList<>() : Media.objects(arr));
    } catch (Throwable ignored) {}
  }

  private void buildEpisodes(JSONArray source, JSONArray schedule, int offset) {
    try {
      JSONObject show = new JSONObject();
      for (String k : new String[]{"streamingEpisodes", "description", "episodes", "nextAiringEpisode", "format", "status"}) {
        if (anime.has(k) && !anime.isNull(k)) show.put(k, anime.opt(k));
      }
      JSONObject input = new JSONObject();
      input.put("show", show);
      input.put("schedule", schedule);
      input.put("source", source);
      input.put("offset", offset);
      String raw = com.koma.app.KomaCore.episodeIndex(input.toString());
      JSONArray arr = raw == null ? null : new JSONArray(raw);
      applyEpisodeList(arr == null ? new ArrayList<>() : Media.objects(arr));
    } catch (Throwable ignored) {}
  }

  private void applyEpisodeList(List<JSONObject> list) {
    if (!alive || list.isEmpty() && !episodes.isEmpty()) return;
    episodes.clear();
    episodes.addAll(list);
    // Streaming names/thumbs for the source entries when Rust didn't carry one.
    if (episodes.isEmpty()) {
      // Fall back to a plain numbered list from the catalogue count.
      int total = anime == null ? 0 : Math.max(anime.optInt("episodes", 0), epNum);
      for (int i = 1; i <= Math.min(total, 3000); i++) {
        try { JSONObject e = new JSONObject(); e.put("n", i); e.put("title", ""); e.put("later", false); episodes.add(e); } catch (Exception ignored) {}
      }
    }
    epAdapter.notifyDataSetChanged();
    filterEpisodes();
    updateEpisodeSummary();
    updateActions();
    String title = currentEpisodeTitle();
    if (anime != null) playerSub.setText("E" + epNum + (title.isEmpty() ? "" : " · " + title));
    scrollEpListToCurrent();
  }

  private void filterEpisodes() {
    filteredEps.clear();
    String q = epSearch == null ? "" : epSearch.getText().toString().trim().toLowerCase(Locale.US);
    List<JSONObject> source = episodes;
    if (q.isEmpty()) {
      // Keep the current episode near the top: display from the current block, but
      // a full list is fine in a 330dp recycled view.
      filteredEps.addAll(source);
    } else {
      for (JSONObject e : source) {
        String num = String.valueOf(e.optInt("n", 0));
        String title = e.optString("title", "").toLowerCase(Locale.US);
        if (num.contains(q) || title.contains(q)) filteredEps.add(e);
      }
    }
    if (epAdapter != null) epAdapter.notifyDataSetChanged();
    if (q.isEmpty()) scrollEpListToCurrent();
  }

  private void scrollEpListToCurrent() {
    if (epList == null) return;
    for (int i = 0; i < filteredEps.size(); i++) {
      if (filteredEps.get(i).optInt("n", -1) == epNum) {
        final int index = Math.max(0, i - 1);
        epList.post(() -> {
          if (epList.getLayoutManager() instanceof LinearLayoutManager)
            ((LinearLayoutManager) epList.getLayoutManager()).scrollToPositionWithOffset(index, 0);
        });
        break;
      }
    }
  }

  private void updateEpisodeSummary() {
    if (columnEpSummary == null) return;
    int total = episodes.size();
    int seen = 0;
    for (JSONObject e : episodes) if (app.store.isWatched(animeId, e.optInt("n", -1))) seen++;
    columnEpSummary.setText(seen + " of " + total + " watched");
    ViewGroup parent = (ViewGroup) epProgressFill.getParent();
    int trackW = epProgressTrack.getWidth();
    if (trackW > 0 && total > 0) {
      epProgressFill.getLayoutParams().width = Math.round(trackW * (seen / (float) total));
      epProgressFill.requestLayout();
    }
  }

  private void fillDetails() {
    if (detailsPanel == null || anime == null) return;
    Context c = app.activity;
    detailsPanel.removeAllViews();
    detailsPanel.addView(Theme.bold(c, "Details", 15f, Theme.TEXT));
    String desc = Media.plain(anime.optString("description", "")).replaceAll("\\s*\\n+\\s*", " ");
    if (!desc.isEmpty()) {
      TextView syn = Theme.medium(c, desc, 12.5f, Theme.TEXT2);
      syn.setLineSpacing(Theme.dpf(c, 3), 1f);
      syn.setPadding(0, Theme.dp(c, 8), 0, 0);
      detailsPanel.addView(syn);
    }
    FlowLayout chips = new FlowLayout(c);
    chips.setGaps(Theme.dp(c, 6), Theme.dp(c, 6));
    chips.setPadding(0, Theme.dp(c, 10), 0, 0);
    for (String g : Media.genres(anime)) {
      TextView chip = Theme.chip(c, g, 11.5f, Theme.TEXT, 0x14F8F8F8, Theme.LINE);
      chips.addView(chip);
    }
    detailsPanel.addView(chips, new LinearLayout.LayoutParams(-1, -2));
  }

  /* ---------- playback callbacks ---------- */

  private void updateProgress() {
    if (!alive) return;
    if (player != null && stream != null) {
      long dur = player.getDuration();
      if (dur == C.TIME_UNSET || dur <= 0) dur = 0;
      long pos = Math.max(0, player.getCurrentPosition());
      if (dur > 0) {
        if (!seeking) {
          seekBar.setFraction((float) (pos / (double) dur));
          timeView.setText(fmt(pos / 1000) + "  " + fmt(dur / 1000));
        }
        // Mark watched near the end.
        if (pos > dur * 0.9 && !markedWatched) {
          markedWatched = true;
          app.store.setWatched(animeId, epNum, true);
          updateEpisodeSummary();
          epAdapter.notifyDataSetChanged();
        }
      }
      // Auto-skip intro/outro.
      double sec = pos / 1000.0;
      if (app.store.autoSkipIntro() && intro != null && !introSkipped) {
        double s = intro.optDouble("start", -1), e = intro.optDouble("end", -1);
        if (s >= 0 && e > s && sec >= s && sec < e) {
          introSkipped = true;
          player.seekTo((long) (e * 1000));
        }
      }
      if (app.store.autoSkipOutro() && outro != null && !outroSkipped) {
        double s = outro.optDouble("start", -1), e = outro.optDouble("end", -1);
        if (s >= 0 && e > s && sec >= s) {
          outroSkipped = true;
          if (hasNextEpisode()) loadEpisode(epNum + 1);
          else player.seekTo((long) (e * 1000));
        }
      }
      updateSkipChip();
    }
  }

  private void updateSkipChip() {
    if (skipChip == null || player == null || stream == null) return;
    double sec = player.getCurrentPosition() / 1000.0;
    if (intro != null) {
      double s = intro.optDouble("start", -1), e = intro.optDouble("end", -1);
      if (s >= 0 && e > s && sec >= s && sec < e) {
        skipLabel.setText("Skip intro");
        skipChip.setVisibility(View.VISIBLE);
        skipChip.setTag("intro");
        return;
      }
    }
    if (outro != null) {
      double s = outro.optDouble("start", -1), e = outro.optDouble("end", -1);
      if (s >= 0 && e > s && sec >= s && sec < e) {
        skipLabel.setText(hasNextEpisode() ? "Next episode" : "Skip outro");
        skipChip.setVisibility(View.VISIBLE);
        skipChip.setTag("outro");
        return;
      }
    }
    skipChip.setVisibility(View.GONE);
    skipChip.setTag(null);
  }

  private void onSkipChip() {
    if (player == null) return;
    Object tag = skipChip.getTag();
    if ("intro".equals(tag) && intro != null) {
      player.seekTo((long) (intro.optDouble("end", 0) * 1000));
      introSkipped = true;
    } else if ("outro".equals(tag)) {
      if (hasNextEpisode()) loadEpisode(epNum + 1);
      else if (outro != null) player.seekTo((long) (outro.optDouble("end", 0) * 1000));
    }
  }

  private void onEnded() {
    if (!alive) return;
    if (!markedWatched) {
      markedWatched = true;
      app.store.setWatched(animeId, epNum, true);
    }
    double dur = player == null ? 0 : player.getDuration() / 1000.0;
    app.store.journalEpisode(animeId, epNum, dur, type);
    app.store.writeProgress(animeId, null, 0, 0);
    updateEpisodeSummary();
    epAdapter.notifyDataSetChanged();
    if (app.store.autoNext() && hasNextEpisode()) {
      loadEpisode(epNum + 1);
    } else {
      updateTransport();
    }
  }

  private void saveProgress() {
    if (player == null || stream == null) return;
    long dur = player.getDuration();
    long pos = player.getCurrentPosition();
    if (dur == C.TIME_UNSET || dur <= 0) return;
    double t = pos / 1000.0, d = dur / 1000.0;
    if (t > 10 && d - t > 25) app.store.writeProgress(animeId, epNum, t, d);
  }

  private void showError(String message) {
    spinner.setVisibility(View.GONE);
    centerPlay.setVisibility(View.GONE);
    errorView.setText(message == null || message.isEmpty() ? "Couldn't play this episode." : message);
    errorBox.setVisibility(View.VISIBLE);
  }

  private String friendlyError(PlaybackException error) {
    int code = error.errorCode;
    if (code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED
        || code == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT)
      return "The video server couldn't be reached. Check your connection and try again.";
    if (code == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
      return "The video link expired or the server refused it. Reload the stream to get a fresh link.";
    if (code == PlaybackException.ERROR_CODE_DECODING_FAILED || code == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED)
      return "This device can't decode this stream's format.";
    return "Playback stopped unexpectedly. " + (error.getCause() != null ? error.getCause().getMessage() : "");
  }

  private static String fmt(long seconds) {
    if (seconds < 0) seconds = 0;
    long h = seconds / 3600, m = (seconds % 3600) / 60, s = seconds % 60;
    if (h > 0) return h + ":" + String.format(Locale.US, "%02d:%02d", m, s);
    return m + ":" + String.format(Locale.US, "%02d", s);
  }

  /* ---------- fullscreen ---------- */

  private void toggleFullscreen() {
    app.setFullscreen(!app.isFullscreen());
  }

  @Override public void onFullscreenChanged(boolean fullscreen) {
    if (root == null || videoBlock == null) return;
    Context c = app.activity;
    SubtitleView sv = playerView.getSubtitleView();
    if (sv != null) sv.setBottomPaddingFraction(fullscreen ? 0.24f : (app.store.ccTop() ? 0.82f : 0.07f));
    if (fullscreen) {
      // Fullscreen video is always sideways: force landscape even when the
      // phone's auto-rotate lock is on.
      app.activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE);
      page.setVisibility(View.GONE);
      fsHolder.setVisibility(View.VISIBLE);
      ViewGroup parent = (ViewGroup) videoBlock.getParent();
      if (parent != null) parent.removeView(videoBlock);
      videoBlock.setBackgroundColor(Color.BLACK);
      videoBlock.setClipToOutline(false);
      playerHeader.setVisibility(View.GONE);
      // Controls overlay the bottom of the picture.
      videoBlock.removeView(controlsBox);
      videoBlock.removeView(videoFrame);
      videoBlock.addView(videoFrame, new LinearLayout.LayoutParams(-1, -1));
      videoFrame.addView(controlsBox, new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM));
      controlsBox.setBackground(Theme.gradient(new int[]{0x00000000, 0xC9000000}, 0, c));
      controlsBox.setPadding(Theme.dp(c, 14), Theme.dp(c, 22), Theme.dp(c, 14), Theme.dp(c, 8));
      fsHolder.addView(videoBlock, new FrameLayout.LayoutParams(-1, -1));
      playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
      setControlsVisible(true);
    } else {
      app.activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
      fsHolder.removeAllViews();
      fsHolder.setVisibility(View.GONE);
      page.setVisibility(View.VISIBLE);
      videoBlock.setBackground(Theme.roundStroke(Theme.BG1, 14, Theme.LINE, 1, c));
      Theme.roundClip(videoBlock, 14, c);
      playerHeader.setVisibility(View.VISIBLE);
      // Controls return below the picture, as the phone page lays them out.
      videoFrame.removeView(controlsBox);
      videoBlock.removeView(videoFrame);
      videoBlock.removeAllViews();
      videoBlock.addView(playerHeader, new LinearLayout.LayoutParams(-1, -2));
      videoFrame.setLayoutParams(new LinearLayout.LayoutParams(-1, videoHeightPx));
      videoBlock.addView(videoFrame);
      controlsBox.animate().cancel();
      controlsBox.setAlpha(1f);
      controlsBox.setVisibility(View.VISIBLE);
      controlsBox.setBackgroundColor(Color.BLACK);
      controlsBox.setPadding(Theme.dp(c, 8), Theme.dp(c, 2), Theme.dp(c, 8), Theme.dp(c, 8));
      videoBlock.addView(controlsBox);
      column.removeView(videoBlock);
      column.addView(videoBlock, 2, blockLayoutParams(c));
      // After leaving landscape, size the inline player to the portrait width again.
      if (videoFrame != null) {
        videoFrame.post(this::updateInlineVideoSize);
        videoFrame.postDelayed(this::updateInlineVideoSize, 320);
      }
    }
  }

  private void updateInlineVideoSize() {
    if (app.isFullscreen() || videoFrame == null) return;
    int width = app.activity.getResources().getDisplayMetrics().widthPixels;
    if (width <= 0) return;
    int height = Math.round(width * 9f / 16f);
    videoHeightPx = height;
    ViewGroup.LayoutParams lp = videoFrame.getLayoutParams();
    if (lp instanceof LinearLayout.LayoutParams) {
      lp.height = height;
      videoFrame.setLayoutParams(lp);
    } else {
      videoFrame.setLayoutParams(new LinearLayout.LayoutParams(-1, height));
    }
  }

  private LinearLayout.LayoutParams blockLayoutParams(Context c) {
    LinearLayout.LayoutParams blp = new LinearLayout.LayoutParams(-1, -2);
    blp.setMargins(Theme.dp(c, 16), 0, Theme.dp(c, 16), 0);
    return blp;
  }

  private void setControlsVisible(boolean visible) {
    controlsVisible = visible;
    if (!app.isFullscreen() || controlsBox == null) return;
    controlsBox.animate().alpha(visible ? 1f : 0f).setDuration(180).start();
    controlsBox.setClickable(visible);
    if (visible) {
      ticker.removeCallbacks(hideControls);
      if (player != null && player.isPlaying()) ticker.postDelayed(hideControls, 4000);
    }
  }

  /* ---------- lifecycle ---------- */

  @Override public boolean onBack() {
    if (app.isFullscreen()) {
      toggleFullscreen();
      return true;
    }
    return false;
  }

  @Override public void onLeave() {
    alive = false;
    ticker.removeCallbacks(tick);
    ticker.removeCallbacks(saveTick);
    ticker.removeCallbacks(hideControls);
    saveProgress();
    if (app.isFullscreen()) {
      app.setFullscreen(false);
      try { app.activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED); } catch (Exception ignored) {}
    }
    if (player != null) {
      try { playerView.setPlayer(null); } catch (Exception ignored) {}
      player.release();
      player = null;
    }
  }

  @Override public void onInsets() {
    if (column != null) column.setPadding(0, 0, 0, Theme.dp(app.activity, 36) + app.bottomInset);
  }

  /* ---------- episode list adapter ---------- */

  private final class EpAdapter extends RecyclerView.Adapter<EpAdapter.Holder> {
    final class Holder extends RecyclerView.ViewHolder {
      final LinearLayout row;
      final TextView num, title;
      final Theme.FrameIcon check;
      Holder(LinearLayout row, TextView num, TextView title, Theme.FrameIcon check) {
        super(row); this.row = row; this.num = num; this.title = title; this.check = check;
      }
    }

    @NonNull @Override public Holder onCreateViewHolder(@NonNull ViewGroup parent, int viewType) {
      Context c = app.activity;
      LinearLayout row = Theme.row(c);
      row.setLayoutParams(new RecyclerView.LayoutParams(-1, Theme.dp(c, 48)));
      row.setPadding(Theme.dp(c, 10), 0, Theme.dp(c, 8), 0);
      TextView num = Theme.bold(c, "", 13.5f, Theme.TEXT2);
      num.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 30), -2));
      row.addView(num);
      TextView title = Theme.bold(c, "", 13f, Theme.TEXT);
      Theme.single(title);
      title.setLayoutParams(new LinearLayout.LayoutParams(0, -2, 1f));
      row.addView(title);
      Theme.FrameIcon check = new Theme.FrameIcon(c);
      check.setLayoutParams(new LinearLayout.LayoutParams(Theme.dp(c, 24), Theme.dp(c, 24)));
      check.addView(Theme.iconNoLp(c, R.drawable.ic_k_check, 12, Theme.PRIMARY_FG),
          new FrameLayout.LayoutParams(Theme.dp(c, 12), Theme.dp(c, 12), Gravity.CENTER));
      row.addView(check);
      return new Holder(row, num, title, check);
    }

    @Override public void onBindViewHolder(@NonNull Holder h, int position) {
      if (position < 0 || position >= filteredEps.size()) return;
      JSONObject e = filteredEps.get(position);
      int n = e.optInt("n", position + 1);
      boolean current = n == epNum;
      boolean watched = app.store.isWatched(animeId, n);
      boolean later = e.optBoolean("later", false);
      Context c = app.activity;
      h.num.setText(String.valueOf(n));
      h.num.setTextColor(current ? Theme.TEXT : Theme.TEXT2);
      String t = Media.str(e, "title", "");
      h.title.setText(t.isEmpty() ? "Episode " + n : t);
      h.title.setTextColor(later ? Theme.TEXT2 : Theme.TEXT);
      h.row.setBackground(current ? Theme.round(Theme.BG2, 10, c) : null);
      h.row.setAlpha(later ? 0.5f : 1f);
      if (watched) {
        h.check.setBackground(Theme.circle(Theme.TEXT, c));
        h.check.setVisibility(View.VISIBLE);
      } else {
        h.check.setBackground(Theme.circleStroke(0x00000000, 0x66F8F8F8, 1.5f, c));
        h.check.setVisibility(View.VISIBLE);
        ((ImageView) h.check.getChildAt(0)).setColorFilter(later ? 0x55F8F8F8 : 0x66F8F8F8);
      }
      if (watched) ((ImageView) h.check.getChildAt(0)).setColorFilter(Theme.PRIMARY_FG);
      h.check.setOnClickListener(v -> {
        boolean next = !app.store.isWatched(animeId, n);
        app.store.setWatched(animeId, n, next);
        updateEpisodeSummary();
        notifyItemChanged(position);
      });
      h.row.setOnClickListener(v -> {
        if (later) { app.toast("This episode hasn't aired yet."); return; }
        loadEpisode(n);
      });
    }

    @Override public int getItemCount() { return filteredEps.size(); }
  }
}

