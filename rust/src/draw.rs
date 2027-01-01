//! Drawing subtitles into the picture of a saved video, so that every player shows them.
use std::{
    io::{BufRead, BufReader, Error, Result},
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{LazyLock, Mutex, atomic::{AtomicU64, Ordering::Relaxed}},
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject,
};

// One episode is saved at a time.
static RUNNING: Mutex<Option<Child>> = Mutex::new(None);
/// Windows ends what is in this job together with Koma, however Koma ends.
static WITH_KOMA: LazyLock<usize> = LazyLock::new(|| {
    let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    // SAFETY: the names may be empty and `limits` outlives the call. The handle stays open on purpose.
    unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const limits).cast(), size_of_val(&limits) as u32);
        job as usize
    }
});
static LENGTH: AtomicU64 = AtomicU64::new(0);
static DONE: AtomicU64 = AtomicU64::new(0);

/// The small FFmpeg that comes with Koma (tools/build-ffmpeg.sh).
pub fn converter() -> Option<PathBuf> {
    let bundled = std::env::current_exe().ok()?.with_file_name("runtime").join("ffmpeg.exe");
    [bundled, Path::new(env!("CARGO_MANIFEST_DIR")).join("target/ffmpeg.exe")].into_iter().find(|path| path.is_file())
}

/// Begins to write `out`: the video with the .ass file `name` in `folder` drawn in.
pub fn start(video: &Path, folder: &Path, name: &str, out: &Path) -> Result<()> {
    let converter = converter().ok_or_else(|| Error::other("the converter is missing"))?;
    let mut child = Command::new(converter)
        .current_dir(folder) // a path inside a filter would need three kinds of escaping
        .args(["-hide_banner", "-nostdin", "-nostats", "-progress", "pipe:2", "-y", "-i"])
        .arg(video)
        .args(["-map", "0:v:0", "-map", "0:a?", "-vf", &format!("ass={name},format=yuv420p")])
        // Close to the original's quality at about its size.
        .args(["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-tune", "animation", "-c:a", "copy", "-f", "mp4"])
        .arg(out)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .creation_flags(0x0800_4000) // no window, and other programs go first
        .spawn()?;
    // SAFETY: both handles are open.
    unsafe { AssignProcessToJobObject(*WITH_KOMA as _, child.as_raw_handle()) };
    LENGTH.store(0, Relaxed);
    DONE.store(0, Relaxed);
    let told = child.stderr.take().expect("it was piped");
    std::thread::spawn(move || {
        for line in BufReader::new(told).split(b'\n').map_while(Result::ok) {
            let line = String::from_utf8_lossy(&line);
            if let Some(length) = line.trim().strip_prefix("Duration: ").and_then(microseconds) {
                LENGTH.store(length, Relaxed);
            } else if let Some(done) = line.trim().strip_prefix("out_time=").and_then(microseconds) {
                DONE.store(done, Relaxed);
            }
        }
    });
    *RUNNING.lock().unwrap() = Some(child);
    Ok(())
}

/// How it ended, or nothing while it is still going.
pub fn ended() -> Option<bool> {
    let mut running = RUNNING.lock().unwrap();
    let result = running.as_mut().map_or(Some(false), |child| child.try_wait().map_or(Some(false), |status| status.map(|status| status.success())));
    if result.is_some() {
        *running = None;
    }
    result
}

pub fn percent() -> u64 {
    (DONE.load(Relaxed) * 100).checked_div(LENGTH.load(Relaxed)).unwrap_or(0).min(100)
}

pub fn stop() {
    if let Some(mut child) = RUNNING.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// "00:23:40.11, start: …" as FFmpeg writes it.
fn microseconds(text: &str) -> Option<u64> {
    let mut parts = text.split(',').next()?.split(':').map(|part| part.trim().parse::<f64>().ok());
    let (hours, minutes, seconds) = (parts.next()??, parts.next()??, parts.next()??);
    Some(((hours * 3600. + minutes * 60. + seconds) * 1e6) as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_read() {
        assert_eq!(microseconds("00:23:40.50, start: 0.000000, bitrate: 1842 kb/s"), Some(1_420_500_000));
        assert_eq!(microseconds("N/A"), None);
    }
}
