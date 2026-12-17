package com.koma.app.phone;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.List;

/** Local library, watch progress and preferences, kept in the same shape the web store uses. */
public final class Store {
  private static final String FILE = "koma_native";
  private final SharedPreferences prefs;

  public Store(Context c) {
    prefs = c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
  }

  public String getString(String key, String fallback) {
    return prefs.getString(key, fallback);
  }

  public void setString(String key, String value) {
    prefs.edit().putString(key, value).apply();
  }

  public boolean getBool(String key, boolean fallback) {
    return prefs.getBoolean(key, fallback);
  }

  public void setBool(String key, boolean value) {
    prefs.edit().putBoolean(key, value).apply();
  }

  /* ---------- My list ---------- */
  public LinkedHashSet<Integer> listIds() {
    LinkedHashSet<Integer> out = new LinkedHashSet<>();
    try {
      JSONArray arr = new JSONArray(prefs.getString("list", "[]"));
      for (int i = 0; i < arr.length(); i++) out.add(arr.optInt(i));
    } catch (Exception ignored) {}
    return out;
  }

  private void saveList(LinkedHashSet<Integer> ids) {
    JSONArray arr = new JSONArray();
    for (Integer id : ids) arr.put(id);
    prefs.edit().putString("list", arr.toString()).apply();
  }

  public boolean inList(int id) { return listIds().contains(id); }

  public boolean toggleList(int id) {
    LinkedHashSet<Integer> ids = listIds();
    boolean added;
    if (ids.contains(id)) { ids.remove(id); added = false; }
    else { LinkedHashSet<Integer> next = new LinkedHashSet<>(); next.add(id); next.addAll(ids); ids = next; added = true; }
    saveList(ids);
    return added;
  }

  public void addToList(int id) {
    if (inList(id)) return;
    LinkedHashSet<Integer> ids = listIds();
    LinkedHashSet<Integer> next = new LinkedHashSet<>(); next.add(id); next.addAll(ids);
    saveList(next);
  }

  /* ---------- watched episodes ---------- */
  private JSONObject watchedAll() {
    try { return new JSONObject(prefs.getString("watched", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public boolean isWatched(int id, int ep) {
    JSONArray a = watchedAll().optJSONArray(String.valueOf(id));
    if (a == null) return false;
    for (int i = 0; i < a.length(); i++) if (a.optInt(i) == ep) return true;
    return false;
  }

  public int watchedCount(int id) {
    JSONArray a = watchedAll().optJSONArray(String.valueOf(id));
    return a == null ? 0 : a.length();
  }

  public List<Integer> watchedEps(int id) {
    List<Integer> out = new ArrayList<>();
    JSONArray a = watchedAll().optJSONArray(String.valueOf(id));
    if (a != null) for (int i = 0; i < a.length(); i++) out.add(a.optInt(i));
    return out;
  }

  public void setWatched(int id, int ep, boolean on) {
    JSONObject all = watchedAll();
    JSONArray a = all.optJSONArray(String.valueOf(id));
    java.util.TreeSet<Integer> set = new java.util.TreeSet<>();
    if (a != null) for (int i = 0; i < a.length(); i++) set.add(a.optInt(i));
    if (on) set.add(ep); else set.remove(ep);
    try {
      if (set.isEmpty()) all.remove(String.valueOf(id));
      else { JSONArray next = new JSONArray(); for (Integer e : set) next.put(e); all.put(String.valueOf(id), next); }
      prefs.edit().putString("watched", all.toString()).apply();
    } catch (Exception ignored) {}
  }

  /* ---------- shelves ---------- */
  public JSONObject shelves() {
    try { return new JSONObject(prefs.getString("shelves", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public String shelfOf(int id) { return shelves().optString(String.valueOf(id), ""); }

  public void setShelf(int id, String name) {
    JSONObject all = shelves();
    try {
      if (name == null || name.isEmpty()) all.remove(String.valueOf(id)); else all.put(String.valueOf(id), name);
      prefs.edit().putString("shelves", all.toString()).apply();
    } catch (Exception ignored) {}
  }

  public LinkedHashSet<Integer> libraryIds() {
    LinkedHashSet<Integer> out = new LinkedHashSet<>(listIds());
    Iterator<String> keys = shelves().keys();
    while (keys.hasNext()) {
      try { out.add(Integer.parseInt(keys.next())); } catch (Exception ignored) {}
    }
    return out;
  }

  /* ---------- resume points ---------- */
  public JSONObject progressAll() {
    try { return new JSONObject(prefs.getString("progress", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public JSONObject progress(int id) { return progressAll().optJSONObject(String.valueOf(id)); }

  public void writeProgress(int id, Integer ep, double t, double dur) {
    JSONObject all = progressAll();
    try {
      if (ep == null) all.remove(String.valueOf(id));
      else {
        JSONObject slot = new JSONObject();
        slot.put("ep", ep);
        slot.put("t", t);
        slot.put("dur", dur);
        slot.put("at", System.currentTimeMillis());
        all.put(String.valueOf(id), slot);
      }
      prefs.edit().putString("progress", all.toString()).apply();
    } catch (Exception ignored) {}
  }

  /* ---------- hidden from Continue watching ---------- */
  public boolean continueHidden(int id) {
    return prefs.getStringSet("continueHidden", new java.util.HashSet<>()).contains(String.valueOf(id));
  }

  public void hideFromContinue(int id) {
    java.util.Set<String> set = new java.util.HashSet<>(prefs.getStringSet("continueHidden", new java.util.HashSet<>()));
    set.add(String.valueOf(id));
    prefs.edit().putStringSet("continueHidden", set).apply();
  }

  public void showInContinue(int id) {
    java.util.Set<String> set = new java.util.HashSet<>(prefs.getStringSet("continueHidden", new java.util.HashSet<>()));
    if (set.remove(String.valueOf(id))) prefs.edit().putStringSet("continueHidden", set).apply();
  }

  /* ---------- journal ---------- */
  public JSONArray journal() {
    try { return new JSONArray(prefs.getString("journal", "[]")); } catch (Exception e) { return new JSONArray(); }
  }

  public void journalEpisode(int id, int ep, double dur, String type) {
    try {
      JSONArray j = journal();
      JSONObject e = new JSONObject();
      e.put("id", id);
      e.put("ep", ep);
      e.put("at", System.currentTimeMillis());
      e.put("dur", dur > 0 ? Math.round(dur) : JSONObject.NULL);
      e.put("type", "dub".equals(type) ? "dub" : "sub");
      JSONArray next = new JSONArray();
      int start = Math.max(0, j.length() - 1999);
      for (int i = start; i < j.length(); i++) next.put(j.get(i));
      next.put(e);
      prefs.edit().putString("journal", next.toString()).apply();
    } catch (Exception ignored) {}
  }

  /* ---------- personal takes ---------- */
  public JSONObject takes() {
    try { return new JSONObject(prefs.getString("takes", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public JSONObject take(int id) {
    JSONObject t = takes().optJSONObject(String.valueOf(id));
    JSONObject out = new JSONObject();
    try {
      out.put("score", t == null ? 0 : t.optInt("score", 0));
      out.put("rewatch", t == null ? 0 : t.optInt("rewatch", 0));
      out.put("note", t == null ? "" : t.optString("note", ""));
      out.put("tags", t == null ? new JSONArray() : t.optJSONArray("tags"));
    } catch (Exception ignored) {}
    return out;
  }

  public void saveTake(int id, JSONObject take) {
    JSONObject all = takes();
    try {
      boolean empty = take.optInt("score", 0) == 0 && take.optInt("rewatch", 0) == 0
          && take.optString("note", "").isEmpty() && take.optJSONArray("tags") == null;
      if (empty) all.remove(String.valueOf(id)); else { take.put("at", System.currentTimeMillis()); all.put(String.valueOf(id), take); }
      prefs.edit().putString("takes", all.toString()).apply();
    } catch (Exception ignored) {}
  }

  /* ---------- manga progress ---------- */
  public JSONObject mangaProgressAll() {
    try { return new JSONObject(prefs.getString("mangaProgress", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public JSONObject mangaProgress(String mangaId) {
    return mangaProgressAll().optJSONObject(mangaId);
  }

  public void saveMangaPage(String mangaId, String title, String cover, JSONObject chapter, int page, int pages) {
    try {
      JSONObject all = mangaProgressAll();
      JSONObject p = new JSONObject();
      p.put("mangaId", mangaId);
      p.put("title", title == null ? "" : title);
      p.put("cover", cover == null ? "" : cover);
      p.put("chapterId", chapter.optString("id", ""));
      p.put("chapter", chapter.optString("chapter", ""));
      p.put("chapterTitle", chapter.optString("title", ""));
      p.put("page", page);
      p.put("pages", pages);
      p.put("at", System.currentTimeMillis());
      all.put(mangaId, p);
      prefs.edit().putString("mangaProgress", all.toString()).apply();
      // Remember read chapters.
      JSONObject read = mangaReadAll();
      JSONArray ids = read.optJSONArray(mangaId);
      java.util.TreeSet<String> set = new java.util.TreeSet<>();
      if (ids != null) for (int i = 0; i < ids.length(); i++) set.add(ids.optString(i));
      set.add(chapter.optString("id", ""));
      JSONArray next = new JSONArray();
      for (String s : set) next.put(s);
      read.put(mangaId, next);
      prefs.edit().putString("mangaRead", read.toString()).apply();
    } catch (Exception ignored) {}
  }

  public JSONObject mangaReadAll() {
    try { return new JSONObject(prefs.getString("mangaRead", "{}")); } catch (Exception e) { return new JSONObject(); }
  }

  public boolean mangaChapterRead(String mangaId, String chapterId) {
    JSONArray ids = mangaReadAll().optJSONArray(mangaId);
    if (ids == null) return false;
    for (int i = 0; i < ids.length(); i++) if (chapterId.equals(ids.optString(i))) return true;
    return false;
  }

  /** The web-compatible localStorage keys for the built-in web account screen. */
  public JSONObject snapshot() {
    JSONObject out = new JSONObject();
    try {
      JSONObject v1 = new JSONObject();
      JSONArray list = new JSONArray();
      for (Integer id : listIds()) list.put(id);
      v1.put("list", list);
      v1.put("watched", watchedAll());
      out.put("koma.v1", v1.toString());
      out.put("koma.shelf.v1", shelves().toString());
      out.put("koma.progress", progressAll().toString());
      out.put("koma.journal.v1", journal().toString());
      out.put("koma.take.v1", takes().toString());
      out.put("koma.audio", audioPref());
    } catch (Exception ignored) {}
    return out;
  }

  /** Pulls account-list changes made in the web account screen back into the native store. */
  public void mergeSnapshot(JSONObject dump) {
    if (dump == null) return;
    try {
      String v1 = dump.optString("koma.v1", "");
      if (!v1.isEmpty()) {
        JSONObject s = new JSONObject(v1);
        JSONArray list = s.optJSONArray("list");
        if (list != null) {
          LinkedHashSet<Integer> ids = listIds();
          for (int i = 0; i < list.length(); i++) {
            if (list.opt(i) instanceof Number) ids.add(list.optInt(i));
          }
          saveList(ids);
        }
        JSONObject watched = s.optJSONObject("watched");
        if (watched != null) {
          JSONObject mine = watchedAll();
          java.util.Iterator<String> keys = watched.keys();
          while (keys.hasNext()) {
            String k = keys.next();
            JSONArray remote = watched.optJSONArray(k);
            if (remote == null) continue;
            JSONArray cur = mine.optJSONArray(k);
            java.util.TreeSet<Integer> set = new java.util.TreeSet<>();
            if (cur != null) for (int i = 0; i < cur.length(); i++) set.add(cur.optInt(i));
            for (int i = 0; i < remote.length(); i++) set.add(remote.optInt(i));
            JSONArray next = new JSONArray();
            for (Integer e : set) next.put(e);
            mine.put(k, next);
          }
          prefs.edit().putString("watched", mine.toString()).apply();
        }
      }
      JSONObject shelves = parseObj(dump.optString("koma.shelf.v1", ""));
      if (shelves != null) {
        JSONObject mine = shelves();
        java.util.Iterator<String> keys = shelves.keys();
        while (keys.hasNext()) { String k = keys.next(); mine.put(k, shelves.opt(k)); }
        prefs.edit().putString("shelves", mine.toString()).apply();
      }
      JSONObject progress = parseObj(dump.optString("koma.progress", ""));
      if (progress != null) {
        JSONObject mine = progressAll();
        java.util.Iterator<String> keys = progress.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          JSONObject remote = progress.optJSONObject(k);
          JSONObject cur = mine.optJSONObject(k);
          if (remote != null && (cur == null || remote.optLong("at", 0) > cur.optLong("at", 0))) mine.put(k, remote);
        }
        prefs.edit().putString("progress", mine.toString()).apply();
      }
      JSONArray journal = parseArr(dump.optString("koma.journal.v1", "[]"));
      if (journal != null && journal.length() > 0) {
        JSONArray mine = journal();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; i < mine.length(); i++) {
          JSONObject e = mine.optJSONObject(i);
          if (e != null) seen.add(e.optInt("id") + ":" + e.optInt("ep") + ":" + e.optLong("at"));
        }
        for (int i = 0; i < journal.length(); i++) {
          JSONObject e = journal.optJSONObject(i);
          if (e == null) continue;
          if (seen.add(e.optInt("id") + ":" + e.optInt("ep") + ":" + e.optLong("at"))) mine.put(e);
        }
        prefs.edit().putString("journal", mine.toString()).apply();
      }
      JSONObject takes = parseObj(dump.optString("koma.take.v1", "{}"));
      if (takes != null) {
        JSONObject mine = takes();
        java.util.Iterator<String> keys = takes.keys();
        while (keys.hasNext()) {
          String k = keys.next();
          JSONObject remote = takes.optJSONObject(k);
          JSONObject cur = mine.optJSONObject(k);
          if (remote != null && (cur == null || remote.optLong("at", 0) > cur.optLong("at", 0))) mine.put(k, remote);
        }
        prefs.edit().putString("takes", mine.toString()).apply();
      }
      String audio = dump.optString("koma.audio", "");
      if ("dub".equals(audio) || "sub".equals(audio)) prefs.edit().putString("audio", audio).apply();
    } catch (Exception ignored) {}
  }

  private JSONObject parseObj(String raw) {
    if (raw == null || raw.isEmpty()) return null;
    try {
      Object v = new org.json.JSONTokener(raw).nextValue();
      return v instanceof JSONObject ? (JSONObject) v : null;
    } catch (Exception e) { return null; }
  }

  private JSONArray parseArr(String raw) {
    if (raw == null || raw.isEmpty()) return null;
    try {
      Object v = new org.json.JSONTokener(raw).nextValue();
      return v instanceof JSONArray ? (JSONArray) v : null;
    } catch (Exception e) { return null; }
  }

  public void clearLocalData() {
    prefs.edit().remove("list").remove("watched").remove("shelves").remove("progress")
        .remove("journal").remove("takes").remove("continueHidden").apply();
  }

  /* ---------- preferences ---------- */
  public String audioPref() { return "dub".equals(prefs.getString("audio", "sub")) ? "dub" : "sub"; }
  public void setAudioPref(String v) { prefs.edit().putString("audio", "dub".equals(v) ? "dub" : "sub").apply(); }

  public String subLang() { return prefs.getString("subLang", ""); }
  public void setSubLang(String v) { prefs.edit().putString("subLang", v == null ? "" : v).apply(); }

  public boolean autoNext() { return prefs.getBoolean("autoNext", true); }
  public void setAutoNext(boolean v) { prefs.edit().putBoolean("autoNext", v).apply(); }

  public boolean autoSkipIntro() { return prefs.getBoolean("autoSkipIntro", false); }
  public void setAutoSkipIntro(boolean v) { prefs.edit().putBoolean("autoSkipIntro", v).apply(); }

  public boolean autoSkipOutro() { return prefs.getBoolean("autoSkipOutro", false); }
  public void setAutoSkipOutro(boolean v) { prefs.edit().putBoolean("autoSkipOutro", v).apply(); }

  public int ccSize() { return prefs.getInt("ccSize", 1); }
  public void setCcSize(int v) { prefs.edit().putInt("ccSize", v).apply(); }

  public int ccColor() { return prefs.getInt("ccColor", 0xFFFFFFFF); }
  public void setCcColor(int v) { prefs.edit().putInt("ccColor", v).apply(); }

  public boolean ccBackground() { return prefs.getBoolean("ccBg", true); }
  public void setCcBackground(boolean v) { prefs.edit().putBoolean("ccBg", v).apply(); }

  public boolean ccTop() { return prefs.getBoolean("ccTop", false); }
  public void setCcTop(boolean v) { prefs.edit().putBoolean("ccTop", v).apply(); }

  public String theme() { return prefs.getString("theme", "dark"); }
  public void setTheme(String v) { prefs.edit().putString("theme", v).apply(); }

  public boolean dataSaver() { return prefs.getBoolean("dataSaver", false); }
  public void setDataSaver(boolean v) { prefs.edit().putBoolean("dataSaver", v).apply(); }

  public boolean migrated() { return prefs.getBoolean("migrated_v1", false); }
  public void setMigrated() { prefs.edit().putBoolean("migrated_v1", true).apply(); }

  /** Copies the webview's localStorage data on first launch so progress carries over. */
  public void migrate(JSONObject dump) {
    if (dump == null || migrated()) return;
    try {
      SharedPreferences.Editor ed = prefs.edit();
      String v1 = dump.optString("koma.v1", "");
      if (!v1.isEmpty()) {
        JSONObject s = new JSONObject(v1);
        JSONArray list = s.optJSONArray("list");
        if (list != null) {
          JSONArray out = new JSONArray();
          for (int i = 0; i < list.length(); i++) if (list.opt(i) instanceof Number) out.put(list.optInt(i));
          ed.putString("list", out.toString());
        }
        JSONObject watched = s.optJSONObject("watched");
        if (watched != null) ed.putString("watched", watched.toString());
      }
      copyJson(dump, "koma.shelf.v1", ed, "shelves");
      copyJson(dump, "koma.progress", ed, "progress");
      copyJson(dump, "koma.journal.v1", ed, "journal");
      copyJson(dump, "koma.take.v1", ed, "takes");
      String audio = dump.optString("koma.audio", "");
      if ("dub".equals(audio) || "sub".equals(audio)) ed.putString("audio", audio);
      ed.putBoolean("migrated_v1", true).apply();
    } catch (Exception ignored) {}
  }

  private void copyJson(JSONObject dump, String key, SharedPreferences.Editor ed, String target) {
    String raw = dump.optString(key, "");
    if (raw.isEmpty()) return;
    try {
      Object v = new org.json.JSONTokener(raw).nextValue();
      if (v instanceof JSONObject || v instanceof JSONArray) ed.putString(target, v.toString());
    } catch (Exception ignored) {}
  }
}
