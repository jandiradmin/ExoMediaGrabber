# ExoMediaGrabber

*Formerly Media Grabber.*

**English** · [Русский](README.ru.md) · Guide: https://exokey.top/mediagrabber/ · All products: [exokey.top](https://exokey.top/)

<a href="https://buymeacoffee.com/exokey"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-exokey-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>

A browser extension for Chrome, Vivaldi, Edge and Brave. It finds the images, video, audio and documents on a page and saves the ones you pick,
puts small download buttons on videos, and gives YouTube a denser home grid, mouse-wheel volume and speed control. Free, open source.

The interface is available in English, Russian, Ukrainian, Japanese, Korean and Simplified Chinese. It follows the browser's language; you can pick another one at the top of the settings page.

![Buttons on a video and speed by mouse wheel](docs/youtube-en.jpg)

## Install
1. Download [ExoMediaGrabber.zip](https://github.com/jandiradmin/ExoMediaGrabber/releases/latest/download/ExoMediaGrabber.zip) and unzip it into a folder you will keep.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped `ExoMediaGrabber` folder.
4. Pin the icon to the toolbar.

To update, unzip the new version into the same folder and press ⟳ on the extension's card.

## What works where
| | macOS | Windows | Linux |
|---|---|---|---|
| Finding and saving files from a page, Instagram | yes | yes | yes |
| YouTube: grid, quality, volume, speed | yes | yes | yes |
| Right-click unlock, clean copy | yes | yes | yes |
| ▶ "Open in player" button | [IINA](https://iina.io) | [PotPlayer](https://potplayer.tv) | — |
| yt-dlp button | yes | not yet | not yet |
| Russian dubbing | yes | not yet | not yet |
| Text and summary from subtitles | yes | only subtitles built into the player | only subtitles built into the player |

The extension as a whole has not been tested on Windows and Linux yet; please report problems in [Issues](https://github.com/jandiradmin/ExoMediaGrabber/issues).

## Use

**Files from a page.** Click the extension icon. A tab opens with everything found on the page: filter by type, size or name,
select, and save to Downloads or to any folder (3 files at a time by default; set fewer, or a pause between files, if a site blocks bulk downloads). The **links only, no thumbnails** checkbox shows everything as a plain list of links without previews;
the **🔗 Links** chip adds all other links of the page (copy only, not downloaded).
**▶ Playlist** puts the selected videos and audio into an `.m3u` playlist in the page's folder in Downloads and opens it in the player (IINA, PotPlayer), so they play one after another. IINA also gets a proper title with a single video (`Show S01E01` instead of `s01e01_1080.mp4`), which makes subtitle search easier.

**📺 All episodes** appears when the page's player has a list of episodes (some online streaming services). Such a player keeps the links to itself until you start an episode. The button goes through the list with the player's own commands, collects the links and selects them, so a whole season can be opened as a playlist or downloaded. Press ▶ on the page first if the player has not loaded yet, then ⟳ Rescan. The links usually expire, often within a day. Players that stream through `blob:` have no direct links.

The tab remembers its filters: chips, search text, sizes, sorting and view.

![Results page](docs/results-en.jpg)

![All episodes from the player, selected in one click (demo series)](docs/episodes-en.jpg)

**Buttons on videos.** Hover over a video. The panel in its corner can open the video in a player, download it, and copy its link or its title with the episode number (`Show S01E01`, handy for finding subtitles).
On Windows the first click on ▶ asks whether PotPlayer is installed and links to its site.
On Instagram it saves the clip with sound (video and audio are joined in the browser, without re-encoding) or without it.

**YouTube**
- Home grid of up to 10 columns; Shorts and games can be hidden. The grid icon in the YouTube header opens quick settings.
- On the watch page, the ⋮ menu of each video on the right becomes a row of buttons under its title (Add to queue, Save, Share and the rest); each presses the same item of YouTube's own menu. The ⋮ itself stays.
- Wheel over the player changes the volume. Ctrl or Alt (⌥) + wheel changes the speed in 0.1 steps, from 0.1× to 4×.
  It is enough to point at the video: the browser does not have to be the active app.
- Ctrl or Alt (⌥) + ↑ / ↓ changes the speed from the keyboard (here the browser must be active).
- Scroll down to the comments and the playing video shrinks into a corner of the page; scroll back up and it returns to its place. The mini player has a close button and a button for real picture-in-picture. It can be turned off in the options.
- The best available quality is switched on automatically; volume and speed are remembered for the next videos.

Buttons, steps, keys, quality and the player are configured on the settings page.

![YouTube mini player while reading the comments](docs/mini-en.jpg)

![Picture-in-picture: speed slider and YouTube captions](docs/pip-en.jpg)

**Picture-in-picture.** The ⧉ button on a video or Alt/⌥ + P opens the video in a floating window with its own play/pause,
−10/+10 s, seek, volume and speed controls (plus previous/next episode on YouTube and on some online streaming services, ⇧P / ⇧N); the mouse wheel changes the volume, Ctrl/⌥/⇧ + wheel the speed, even when the browser is in the background.
If a video file has several audio tracks, a ♪ 1/3 button (or the A key) switches between them; Chrome and Vivaldi expose the tracks only with the `chrome://flags/#enable-experimental-web-platform-features` flag on.
YouTube captions, when they are on in the player, move into the window with the video and scale with it; C turns them on and off. The speed also has a slider from 0.25× to 4× (in a narrow window, point at the speed number).
The window position (also on a second display) and size are remembered. The screen doesn't sleep while a video plays in picture-in-picture. An embedded YouTube player on another site moves into the window as a whole (with YouTube's own controls) and continues from the same second. Keys in the window: space, ←/→ ±5 s, ↑/↓ volume, [ ] speed ±0.1, 0 the video's own size, 1 +25 %, 2 +50 %, 3 +75 %, 4 the largest window the browser allows (half the screen); + / − or Shift + wheel resize in steps of 10 % of the video size (keys and the wheel modifier are set in the options).

**Image zoom.** Point at a thumbnail and the best version that can be found appears next to it: Amazon, eBay, Etsy, AliExpress, Pinterest, X, Reddit, Wikipedia, Google Images and Shopify stores have their own rules, other sites use what the page itself offers.
The thumbnail gets buttons: download (S), open in a new tab (O), copy the photo (C; Shift+C copies the link), and a cross that turns both the buttons and enlarging off on this site. The list of such sites is in the options, where a site can be removed from it. Esc closes the picture. In the options you can turn it off, set a delay, or show it only while a key is held.
It is off on YouTube from the start, because previews there already play on hover.

![Image zoom: the large picture next to the thumbnail](docs/zoom-en.jpg)

**Right-click and clean copy.** Right-click the extension icon:
- **Allow right click (this tab)**: the site can no longer block the context menu, text selection,
  dragging and copying. It applies at once, without reloading.
- **Always on this site**: the list of sites is on the settings page.
- **Clean copying** (on by default): the clipboard gets exactly the selected text, the site can't append "Read more at https://…".
  Input fields and editors (Google Docs, Figma, code editors) are left alone.
- **Copy without formatting**: plain text only.

On any site, if an image or video is covered by an invisible layer, made unclickable, or shown as a CSS background,
right-click still offers "Save image as…" / "Copy video address" (not over text or links).

## yt-dlp button (macOS)
Saves the video of the current page with [yt-dlp](https://github.com/yt-dlp/yt-dlp) to `~/Downloads/<page title>/`.

```
brew install yt-dlp ffmpeg
bash ~/ExoMediaGrabber/native/install.sh
```

Use the path of your own extension folder, then restart the browser. If the extension ID differs, pass it: `install.sh <ID>`.
When a site asks for a login, the helper retries with the cookies of the browser you clicked in; macOS asks for Keychain access once.
To remove it: `bash native/uninstall.sh`.

## Text and summary

![Text and summary page, an example](docs/summary-en.jpg)
The **Text and summary** button on a video collects its subtitles into one text with timestamps, then Claude writes it up in the language you pick in the settings, whatever language the video is in (the interface language by default): a short overview, topics as collapsible headings with a timestamp and a copy button each, and a conclusion. Subtitles come from the player itself or, on macOS, through yt-dlp
(YouTube's automatic captions included; run `native/install.sh` first). Videos without subtitles are not transcribed.

The text is free. The summary needs your own [Claude API key](https://platform.claude.com/settings/keys), added in the options; the page shows the approximate cost of each summary. Copy the result or save it as `.md`.

## Russian dubbing (macOS)
Downloads an English video and voices it in Russian with a local [SoniTranslate](https://github.com/R3gm/SoniTranslate).
Speech recognition, translation and the voice (Silero, offline) run on your Mac; the online Microsoft voices remain as an option.
Progress shows on the extension icon (percent; the icon's right-click menu lists the jobs, a click on a finished one shows it in Finder), and a notification comes when the dub is ready. A video file from disk: right-click the extension icon → “Dub a file from disk…”; the result is saved next to the original. The output folder (also for yt-dlp) is set in the options, default ~/Downloads.
The setup takes several gigabytes; the commands are in the [Russian README](README.ru.md#дубляж-macos).

## Privacy
The extension collects nothing and sends nothing to the developer. Settings stay in the browser. Access to all sites is needed to find media and
show the buttons on videos. Only the downloads themselves and yt-dlp go online (and the optional Microsoft voices for dubbing).
If you add a Claude API key, the summary sends the video's title and subtitles to Anthropic. The key is stored unencrypted in this browser, out of reach of websites, and is sent only to Anthropic.

Download only what you have the right to, and follow the rules of the sites you use.

## License
[MIT](LICENSE). SoniTranslate is a separate project under Apache 2.0. Frames in the screenshots: Big Buck Bunny and Sintel, subtitles: Sintel, © Blender Foundation, CC BY 3.0.
ExoMediaGrabber is not affiliated with YouTube, Instagram, IINA or PotPlayer.

## Support
ExoMediaGrabber is free. If it helps you, you can [buy me a coffee ☕](https://buymeacoffee.com/exokey). The link is also in the extension: the ☕ button on the results page, and at the bottom of the options and the summary page. All our products: [exokey.top](https://exokey.top/).
