# Jellyfin server

AIOMetadata can present a configuration as a Jellyfin server. A Jellyfin client signs in to it the way it would to a real server and gets libraries made of your catalogs and collections, title pages with the metadata you already configured, a version picker fed by your stream addon, Continue Watching, Next Up, Upcoming, watched ticks, a watchlist and skip-intro markers. Nothing is transcoded or stored: AIOMetadata answers the browsing side of the Jellyfin API and the client fetches the video straight from the stream addon.

It is optional. With it switched off the addon behaves exactly as before.

## Before you start

- **Switch it on.** `JELLYFIN_API_ENABLED=true` in the environment, or **Jellyfin API** under **Server** in the dashboard. The **Jellyfin** tab described below appears in the configuration page only once it is on.
- **A stream addon.** Without one, titles browse but do not play. Any addon that answers stream requests works; AIOStreams is the one most people use and the one that adds the most (media info, subtitles, release details).
- **HTTPS on a stable hostname.** Clients keep the address they signed in with, and playback URLs are handed to them as given by the stream addon.
- **Redis is recommended.** Sign-in tokens and Quick Connect codes live there. Without it they are kept in memory, so every restart signs every client out.
- **A database.** Positions and watches played through the server are written to the `jellyfin_playstate` table in the same database the rest of the addon uses.

## Connecting a client

Open your configuration, save it, and open the **Jellyfin** tab, after **Watch Tracking** (the **Jellyfin** button next to **Install** goes there too). It lists what a client needs in the order you set it up: the server address, signing in, the stream addon, then how titles browse.

![The Jellyfin tab: server address, Quick Connect, client password and the stream addon](images/jellyfin/connect.jpg)

| | |
|---|---|
| Server address | `https://<your-host>/jellyfin/<configuration id>` |
| User | one of the users listed on the client's sign-in screen; the first is you |
| Password | the configuration password, or the client password below |
| Quick Connect | a code shown by the client, entered in the Jellyfin tab |

Treat the address like the install URL: anyone holding it and a password can browse your catalogs.

**Configuration password.** Works everywhere the configuration password works. An account created through a sign-in provider never set one, which is what the client password is for.

**Client password.** A separate password that only opens this address. Replacing it signs every client out, which is the quickest way to revoke a device you no longer trust.

**A person's own password.** On **People**, **Invite** gives someone a link, or a QR code, to choose a password only they know. It signs in to their profile and no other: their app needs a password again before it switches to anyone else, and it opens neither the configuration nor the viewing page. The page then shows the server address and their user name, and takes the code of a TV's Quick Connect. They can bookmark it and add devices later without you. A link works once and closes after three days. A new invite replaces a forgotten password, and **Remove access** signs them out everywhere while their history stays.

**A PIN in any app.** An app that never asks for a PIN takes it in its password box, after the password and a slash: `password/PIN`. Someone signing in with their own password does not need it.

**Quick Connect.** The client shows a code, you enter it in the Jellyfin tab, and the client is signed in without any password, as the person picked above the code. The code is approved as soon as its sixth digit is typed or pasted. Codes expire after ten minutes. Clients that lack Quick Connect use the client password.

A sign-in lasts until the client goes thirty days without using it (`JELLYFIN_TOKEN_TTL`, seconds); every use starts the thirty days again. Sign-ins are kept in the database, so a restart or an update never signs a client out.

## People

The server shows a list of users on the sign-in screen, the way a household's Jellyfin does. The first user is you. Any further user is a card in the **People** tab, the same cards that give each Stremio profile its own install link, and a user is made of:

![Two user cards: your own, and an anime user marked as the same person as you](images/jellyfin/users.jpg)

- **Tags.** The catalogs, collections and search catalogs the user sees are the ones carrying any of the user's tags. Tags themselves are made in **Catalogs**; a tag with a content rating caps what the user can open. A user with no tags sees everything.
- **Who is this.** **You, on fewer catalogs** is you on another set of catalogs: it shares your Continue Watching and watched marks, and what it plays is written to your trackers. **Someone else** is another person, with their own Continue Watching, watched marks and watchlist kept apart from yours; nothing they play or favourite reaches your trackers. What they read from your trackers is their card's **Continue Watching from** pick, so a person who should see your history without writing to it is **Someone else** with that pick left on Automatic.
- **Accounts.** A user who is someone else can connect their own Simkl, MDBList, PublicMetaDB, AniList and MyAnimeList. Once any is connected, everything they play, mark, drop or heart goes to those accounts alone, their shelves read from them, and your trackers are neither read nor written for them. Each account has its own **Watch tracking** switch and **Movies** and **Series** filters; **It counts as watched** in **Watch Tracking** applies to everyone. Simkl can be connected with a PIN typed on the user's own phone. **You, on fewer catalogs** can't be picked while accounts are connected.
- **Continue Watching from**, **Watchlist** and **Skip intro and credits**, explained in the sections below. Each card carries its own copies, so a user who is you can still read a different watchlist shelf or a different skip source.
- **Jellyfin.** The **Jellyfin** part of the card holds the user's PIN, a stream addon and skip source of their own, and when a title counts as watched for them. The stream addon and skip source in step 3 of the **Jellyfin** tab are everyone's, yours included, until a card sets its own.
- **Picture.** Click the avatar to set an image URL, or to upload a picture where the server allows it (`JELLYFIN_PICTURE_UPLOADS_ENABLED`). An uploaded picture is cropped to a square and kept on this server, so an exported configuration does not carry it to another one.

A user is stored in the configuration and reaches the client once the configuration is saved.

### What users are for

Users are not only for other people. Because each one carries its own tags and its own pickers, they double as profiles of a single account, and the sign-in screen becomes a way to switch between them on any client.

**Two views of one account.** Tag your film and series catalogs `tv` and your anime catalogs `anime`, then make two users: one holding `tv`, one holding `anime`. Signing in as the first gives a client with nothing but films and shows, and a **Watchlist** pick of MDBList so its favourites are that shelf. Signing in as the second gives an anime-only client, its **Watchlist** pointed at Simkl's anime shelf and AniList, and, with **Continue Watching from** set to Simkl, Next Up and the watched ticks read from it rather than from whichever tracker comes first under Automatic. Both are you: as **You, on fewer catalogs**, plays from either land on your trackers and both share one Continue Watching. Make the anime user **Someone else** instead and it keeps reading your trackers but writes nothing, which is the way to browse and watch under a second identity without the trackers ever hearing about it.

**A household.** A partner gets a person set to **Someone else**, with their own accounts connected: their plays land on their Simkl or MDBList, their Continue Watching and Next Up come from it, and their **Watchlist** library is their own list. A child gets a user holding a tag with a content rating on it, so the catalogs they see are the ones carrying that tag and nothing above the rating opens, plus **Skip intro and credits** and a watchlist of their own if wanted.

**A trial of one tracker.** A user that is you, with **Continue Watching from** set to one service, shows what that service alone would put on the shelves, without changing what your own card reads.

Users cost nothing on the server: they are a scoping of the same configuration, and a client remembers which one it signed in as.

## Libraries

Every browsable catalog in the configuration becomes a library. Movie and series catalogs are typed as such, so clients file them under Movies and Shows; anime and other types are left untyped and appear as plain folders.

### Collections

Libraries are served in the order of the **Catalogs** list, which holds your collections too: drag a collection anywhere in it, between any two catalogs, and clients show it there. A collection that was never moved sits ahead of every catalog.

- A **catalog** can carry **Row options**, from its menu in the list: a row title that only Jellyfin clients see, a hidden title, and numbering for a top-ten style row. Its tags decide which users see it.
- A **collection** becomes a library of its own, typed as a box set library so clients draw it as one, with the collection's backdrop as its artwork. Each **folder** in it is one box set, carrying the folder's cover, backdrop and logo, drawn in the folder's shape (poster, landscape or square). Opening a box set lists the folder's **sources** walked in order, one after the other, with a source's genre applied where one is set and duplicates dropped, paged the way any library is. A folder whose sources are all outside the user's catalogs is not shown, and a collection with no folder left is not shown either.

![A collection in the builder, its Users field marked Jellyfin only](images/jellyfin/collection-users.jpg)

A collection can be restricted to users through the **Users** field in the editor. A collection with no users is for everyone. A collection cannot be created or edited from a client; the server declines the request and points at the configuration. Rows in an imported design become row options on their catalogs when the import is applied.

### Search

![Search catalogs, each row carrying its tag chip](images/jellyfin/search-tags.jpg)

Search catalogs are tagged too, from the tag chip on each row under **Search**. Once any search catalog carries a tag, a user searches only the search catalogs holding one of their tags, so a child's user can search the kids catalog and nothing else, and an anime user is not offered a film search. While no search catalog is tagged, every user searches everywhere. A user with no tags always searches everywhere.

## Playback

### The version picker

A title's versions are the stream addon's streams, returned as the item's media sources, so the client builds the same version picker it would for a server holding several files. By default a title opens at once with a placeholder version and the addon is asked when the picker is opened or play is pressed. A client that names `MediaSources` in the fields it asks for, as Infuse does, builds its picker from the item and plays nothing without them, so it is always answered in full. For a client that builds its picker from the title without asking, **Wait for streams when a title opens** in the Jellyfin tab makes the title wait for the addon so the versions are there on open; it is off by default, since a title that opens at once suits the clients that ask on their own. The instance's `JELLYFIN_RESOLVE_ON_OPEN` sets the rule: `user` leaves it to that switch, `always` and `never` decide for everyone and the switch shows as set by the server. The most versions offered is `JELLYFIN_MAX_MEDIA_SOURCES` (50).

Each version carries what can be read from the stream: resolution and dynamic range, video codec, audio codec, channels and a profile such as Dolby TrueHD with Atmos or DTS:X, languages, file size, bitrate and runtime. Where the stream addon sends parsed release data the picture is complete; where it does not, the release name is parsed on the server. Clients render this as the badges on their title pages.

The stream addon adds parsed data only for a user agent it recognises. `JELLYFIN_STREAM_USER_AGENT` sets what the server sends; for AIOStreams a value starting with `AIOStreams/` is what unlocks it.

### Players that drop the sign-in

Some clients hand the video to a player that leaves out the sign-in token when it fetches the stream, the download or a subtitle. Such a request plays when it carries the `PlaySessionId` a signed-in client was given for that title. It opens that one title, as the user it was given to, so their rating limit, viewing hours and download setting still apply. It stops working when that client signs out, when the user is removed, or after twelve hours (`JELLYFIN_ISSUED_SOURCE_TTL`, seconds). A subtitle address with neither token nor `PlaySessionId` is answered only for a subtitle list a signed-in client was sent within the last hour (`JELLYFIN_SUBTITLE_TTL`). Everything else still needs the token.

### Subtitles

External subtitles come from two places, both offered as subtitle streams on each version:

- the subtitle links a stream itself carries;
- every addon in the configuration that declares a subtitle resource, asked with the file's hash, size and name so it can match the release.

Anime titles known under a Kitsu or MyAnimeList id are also asked under their IMDb id, since most subtitle addons only know that one. The subtitle languages a profile chose in its client (its ordered `SubtitleLanguages` list, else `SubtitleLanguagePreference`) come first, up to `JELLYFIN_SUBTITLES_PER_PREFERRED_LANGUAGE` files each. The other languages are spread round-robin so one language with dozens of files does not crowd out the rest: `JELLYFIN_SUBTITLES_PER_LANGUAGE` per language, `JELLYFIN_SUBTITLES_MAX` in total. A stream's own subtitles stay ahead of the addons', picked as they would be without them. A `PlaybackInfo` body with `SkipSubtitles: true` is answered without asking the subtitle addons; asking again for the same version without it adds theirs after the tracks already sent, at the same indexes. SRT, WebVTT, ASS and JSON are converted to whatever the client asks for. Converted text is kept in memory (`JELLYFIN_SUBTITLE_BODY_CACHE_MB`) so a seek or a second device does not fetch the file again.

### Which audio and subtitle a title starts on

Each version names the audio and subtitle track to start on, picked from the settings the user saved in their client:

- **Audio.** With "play default audio track" on, the track the file marks as default. With it off, the first of the user's audio languages the file has, else the file's default. `OriginalLanguage` in that list stands for the language the title was made in, and is followed even with the setting on. A commentary or audio description track is picked only when the file has no other track in that language, or when `AudioTypes` (`main`, `description`, `commentary`) ranks it higher.
- **Subtitles.** By subtitle mode:
  - `None`: no subtitle.
  - `Default`: the file's own default or forced track, in one of the user's subtitle languages when any are set.
  - `OnlyForced`: a forced track in one of the user's languages, or one with no language tag.
  - `Always`: a full track in the first of the user's languages that has one, else a forced one.
  - `Smart`: the same as `Always` when the audio is not in one of the user's subtitle languages, otherwise only a forced track.

Within a language the file's own subtitles come before external ones, then `SubtitleTypes` (`normal`, `sdh`, `forced`, `signs`) decides. An external subtitle is only picked in a language the user set, and never in `Default` mode. With no language set, a forced track the file does not mark as default is only picked in the language of the audio, or with no language tag.

The file's own tracks can only be picked when the stream addon sends the file's real track list. When the languages come from the release name, playback starts on the first audio track and only an external subtitle can be picked.

### Trailers

Trailers come from the metadata provider, or from a trailer addon named in the configuration (`TRAILER_ADDON_*` settings). Up to `JELLYFIN_MAX_TRAILERS` are offered per title.

### Skip intro and credits

Intro, recap and outro markers are served as media segments, so a client with a skip button shows one. The **Skip intro and credits** picker chooses where they come from:

| Choice | Source |
|---|---|
| Automatic | PublicMetaDB when a key is set, then AniSkip for anime, then IntroDB for what is still missing |
| PublicMetaDB only | your PublicMetaDB key and nothing else |
| AniSkip only | AniSkip, the anime skip database, keyed by MyAnimeList id; needs no key, nothing for non-anime |
| IntroDB only | IntroDB, which needs no key |
| Off | no markers, no button |

Each lookup sends the title, season and episode to the service asked. AniSkip is asked under the episode's MyAnimeList entry and number, so an anime browsed by TVDB seasons is translated first; its openings and endings become the intro and outro markers, and its recaps the recap marker. Its submissions are made against one release each, so the file's own length is sent when the stream addon reported it (the metadata's otherwise) and the release nearest to it answers; a length more than a tenth off every known release is a different cut and gets no markers from it. Other users inherit your choice unless their card says otherwise.

### Theme songs

With **Anime theme songs** on, an app that asks for a title's theme music gets the anime's first opening, or its first ending when it has no opening. A season gets its own, and a show gets its first season's. Songs come from [AnimeThemes](https://animethemes.moe), found by the MyAnimeList or AniList entry the title's first episode maps to, and the app is sent to the file there. AnimeThemes does not answer every app; with `JELLYFIN_THEME_SONGS_THROUGH_SERVER` on, this server passes the file on instead, keeping no copy, at up to 4 MB in and out for each play. Titles that are not anime get none, as does an anime AnimeThemes does not have. The files are Opus audio in an Ogg container, so an app has to be able to play those.

**Theme songs from a link** takes the address of a JSON file of theme songs, for shows and for anime without a song on AnimeThemes. A raw GitHub link works, as does the link of the file's page there. The file is a list, or an object with the list under `entries`:

```json
{ "slug": "Example", "title": "Example - Main Theme", "year": 2008, "ids": { "tvdb": 81189, "imdb": "tt0903747" }, "sources": [{ "format": "mp3", "url": "https://example.com/theme.mp3" }] }
```

`title` and one `url` are needed. A show is found by its TVDB or IMDb id first. An entry without ids is matched by name, using the year or country in the entry when there is one, and only when no other show of that name could be meant. An entry whose `slug` names another show than its `title` is left out of that. Films are found by IMDb id alone. Files are mp3, ogg, m4a, aac, flac or wav. The server reads the file once for everyone and checks it for changes every day.

## Watch history

### What the server records

![Watch Tracking, with It counts as watched set to When it's finished](images/jellyfin/watch-tracking.jpg)

Clients report playback the way they would to Jellyfin: a start, progress every few seconds, pauses, and a stop. The server writes the position to the playstate table and reports the play to every tracker with watch tracking on, through the same path the addon uses for its own playback reporting. A title is marked played once a stop lands at or past `JELLYFIN_PLAYED_THRESHOLD` percent of its runtime (80, the same point the trackers mark a watch); the runtime is the player's own length when the client reports one in the play state's `Item.RunTimeTicks`, else the file's length as the stream addon reported it, else the metadata's. A stop before that keeps the position for Continue Watching.

The table records every play and every watched mark whatever **It counts as watched** is set to, so Continue Watching, the ticks and **This server only** work either way. The trackers are another matter.

A tracker records a play only when all three hold:

1. the service is connected under **Integrations**;
2. its switch in the **Watch Tracking** tab is on, the media type is one the service's options include, and **It counts as watched** in the same tab is set to **When it's finished**, with **Jellyfin apps** on;
3. the play went through a server that reports playback: this addon's Jellyfin server, or AIOStreams' with the handoff described further down.

Plays from Stremio are recorded in this table too, under their own switch; see [Stremio](#stremio).

A title played in any other client, or on a Jellyfin server that was not signed in to through this addon, records nothing here, whatever the trackers show for it.

- Between pause and stop, a playing position is written every `JELLYFIN_PROGRESS_WRITE_INTERVAL` seconds, so a client that closes without stopping loses at most that much. Only the table is written in between; trackers hear the start, pauses and the stop.
- A mark-played or mark-unplayed that repeats a decision within `PLAYBACK_MARK_REPEAT_WINDOW` seconds is an echo of it and is not sent again.
- A film is recorded under both its IMDb and TMDB ids, and an episode under every id its show is known by, so a client that opens the same title from an anime catalog and a series catalog sees one history.

**How writes reach the trackers.** A play, a mark, a drop or a watchlist change is stored in the database first and the request returns; the trackers are written from there. Each tracker account gets its writes one at a time and in the order they were made, which is what Simkl's per-user write lock and one-write-a-second limit ask for, while `TRACKER_OUTBOX_CONCURRENCY` accounts are written at once. A write that gets no answer, a server error, a rate limit or Simkl's write lock is tried again later, backing off up to an hour between tries, until `TRACKER_OUTBOX_MAX_AGE_HOURS` have passed; one the tracker refuses outright, such as an id it does not know, is dropped and logged. A waiting start or pause is replaced by the next event for the same title, and a mark by the next mark, so a burst sends only what is still true; a stop is never replaced. A start that could not go out within `TRACKER_OUTBOX_START_WINDOW` seconds is not sent. Queued writes survive a restart. What this server recorded shows in the client at once; the snapshots read from the trackers are read again once the writes land. A write for a user with accounts of their own is queued under that user and sent with their account; before going back to an older version, let the queue drain (`TRACKER_OUTBOX_MAX_AGE_HOURS`), since an older version sends those writes with yours.

### The tracker picker

Reading and writing are two different things here. Every play through the server is **written** to every tracker with watch tracking on, whatever is picked below, as long as the user is you. **Continue Watching from** on a user card decides what is **read back** from them and shown in the client, on top of what was played through this server:

| Choice | Continue Watching | Watched ticks, Next Up, Upcoming |
|---|---|---|
| Automatic | paused titles of every connected tracker, merged, newest first | the first connected in the order MDBList, Simkl, PublicMetaDB |
| One tracker | that tracker alone | that tracker alone |
| This server only | what was played here | what was played here |

**Automatic** is the default. Continue Watching is the union of every tracker's paused titles, so a film paused on one and a show paused on another both appear. The watched ticks, Next Up and Upcoming come from one tracker only, the first connected in the order above, because a title cannot read as unwatched in a library while sitting part-played in Continue Watching just because two trackers were asked and disagreed.

**One tracker** makes that tracker the only thing read: Continue Watching, ticks, Next Up and Upcoming all follow it. Pick this when two trackers disagree and you want one to win, or when one holds a history you do not want on the shelves.

**This server only** reads nothing from any tracker. Continue Watching, Next Up and the ticks show what was played through this server, on this configuration, and nothing watched elsewhere appears. Plays are still reported to the trackers. It is also what the playstate sync below keys on: a configuration set to this is skipped by it, so nothing is pulled from the trackers in the background either. Titles the sync already pulled before the switch stay in the table, which is why a tick can survive the change.

A user that is not you never writes to your trackers, whatever their card says. With accounts of their own they write to those; without, they write nowhere. Their card's own **Continue Watching from** pick decides what they read: a user with accounts reads only their accounts, Automatic meaning all of them; a user without accounts left on Automatic sees your trackers' paused titles and history on top of their own plays, which is how a user set up as someone else can follow your history without touching it; set to **This server only** they see their own plays alone.

**Dropping a show.** A thumbs-down on a series, in a client that offers one, drops it: it leaves Continue Watching, Next Up and Upcoming, and the series reports the dislike back so the button shows its state. Playing an episode of it to the end, or marking one watched, takes the drop back. The drop is written to every connected tracker with watch tracking on (Simkl's dropped list, MDBList's and PublicMetaDB's dropped shows), and a thumbs-up or clearing the rating takes it back; Simkl has no undrop, so the show moves to Watching there. When the tracker read is Simkl, MDBList or PublicMetaDB, that tracker's dropped list is what counts, so a show dropped or taken back on its website follows; otherwise the drop is kept on this server. A thumbs-down on a film or an episode stores nothing.

Not every tracker holds every kind of state:

| | Paused positions | Watch history | Next Up | Upcoming | Watchlist |
|---|---|---|---|---|---|
| MDBList | yes | yes | yes, its own Up Next | yes | movies, series |
| Simkl | yes | yes | shows in **Watching** | | movies, series, anime |
| PublicMetaDB | yes | yes | derived from history | | |
| AniList, MyAnimeList | | | | | anime |

### The shelves

**Continue Watching** merges the positions held in the playstate table with the paused titles of the trackers chosen above. A position played here wins over the tracker's copy of the same title. Trackers expire paused sessions on their own schedule (MDBList after thirty days), and a session a client started but never paused or stopped is completed by MDBList on its side, so a title that vanished from the shelf without being finished here was most likely closed by the tracker.

**Next Up** lists the next unwatched episode of shows in progress. From MDBList it is MDBList's own Up Next list, read `JELLYFIN_NEXTUP_MDBLIST_PAGES` pages deep; from Simkl it is the next episode of every show in the Watching list, so a planned, on-hold or dropped show never shows up at its first episode, plus the first episode of the next season of an anime finished, or begun, within `JELLYFIN_NEXTUP_SEQUEL_DAYS` days, since Simkl keeps each anime season as an entry of its own and never moves on to the next; from PublicMetaDB and from plays through this server it is derived from the last finished episode, looking back `JELLYFIN_NEXTUP_OWN_DAYS` days. Specials and unaired episodes are never offered. A candidate that turns out to be finished, unaired or unknown to the metadata is skipped and the page is filled from the ones after it; the reason is in the debug log.

**Upcoming** lists episodes airing within `JELLYFIN_UPCOMING_DAYS` days for every show MDBList lists as followed, plus the shows on the watchlist, plus up to `JELLYFIN_UPCOMING_LOCAL_SHOWS` shows known only from plays here, plus watchlist films not yet released, plus, on Simkl, the next season of an anime the user finished, dated from Simkl's calendar. A next season already on any of the user's Simkl lists is left to that list. The watchlist is read `JELLYFIN_UPCOMING_WATCHLIST_LIMIT` titles deep for shows and for films alike, so a watchlisted show is followed whichever tracker the profile reads. The followed list is kept `JELLYFIN_UPCOMING_TTL` seconds.

**A client's calendar** lists the episodes of the same shows, and the watchlist's films, between the dates it asks for. **Popular releases on the calendar** adds popular films nobody listed: those opening in cinemas in the user's country, those first out digitally, on disc or on TV in any country, or both. The lists come from TMDB by month, along with the release dates of each film in the digital one, and are shared by everyone they read the same for. Only a client that asks its calendar for films shows them.

**Watched ticks** on a film or episode mean the tracker's history, or the playstate table, lists it. A series shows its progress as watched out of aired, counting only regular episodes that have already aired, so a show with specials or a season still airing can reach a full tick. Ticks are applied on library pages, Latest rows and search results alike.

### How tracker state is read

The chosen tracker's library is copied into the database once, then kept current from what changed since the last read: Simkl's activity digest and the items changed since then, MDBList's journal of changes, and for PublicMetaDB, which has neither, the newest plays until one already held. The whole library is read again only when a tracker cannot say what changed. Each time the copy moves, it is written into a watch index of the titles as this server names them, with the shows' watched counts; a page asks the index for its own titles, so a large history is neither re-read nor held in memory. Only Next Up, the followed shows and the dropped ones are kept per account, and a restart picks all of it up from the database without reading any tracker. Each history is read to its end, however long; reading stops early only if a tracker starts repeating pages, which is logged as a warning.

Paused positions are read from each tracker again only once its activity says playback moved (Simkl and MDBList), at most every `JELLYFIN_RESUME_MAX_AGE` seconds otherwise; PublicMetaDB, which reports no activity, every `JELLYFIN_RESUME_TTL` seconds. A tracker's activity is itself checked on its own schedule (Simkl's is your Simkl sync interval, 30 minutes by default), so a title paused on another device can take that long to reach Continue Watching. A play through this server shows at once, and both are read again once the trackers have it.

Every read and write to MDBList goes through the addon's rate limiter and counts against the key's daily quota; Simkl's per-token limits are respected the same way. A `429` in the log is the limiter being hit upstream and the request retried, not lost.

### The playstate sync

Every `JELLYFIN_PLAYSTATE_SYNC_INTERVAL` seconds (thirty minutes) the server pulls tracker state into the playstate table for each configuration with a tracker chosen that a client signed in to within `JELLYFIN_PLAYSTATE_SYNC_ACTIVE_HOURS`, starting `JELLYFIN_PLAYSTATE_SYNC_DELAY` seconds after boot. It works on `JELLYFIN_PLAYSTATE_SYNC_CONCURRENCY` configurations at once, waits at most `JELLYFIN_PLAYSTATE_SYNC_USER_TIMEOUT` seconds on any one, and stops at `JELLYFIN_PLAYSTATE_SYNC_BUDGET` seconds; the configurations a run does not reach go first in the next, a minute later. The table wins on anything it already holds:

- a paused title the table has never seen takes the tracker's position and date;
- a title the table holds at a position is only marked finished when the tracker dates the watch after that position, since an older watch is the earlier viewing this one is a rewatch of;
- a title the table already marks played is left alone.

A title unmarked on the tracker is followed as well. The titles the tracker listed as watched are remembered for `JELLYFIN_TRACKER_SEEN_DAYS` days, and one that has left the list by the next read is cleared from the table, unless it was played through this server since the earlier read or is part way through a rewatch. A read that loses more than half the list, and more than ten titles, at once is treated as a failed read and clears nothing.

The sync is logged under the configuration it runs for, so the log filter by configuration id shows it.

## Watchlist

The watchlist is the client's favourites. Marking a title favourite adds it to the trackers, removing the favourite takes it off them, and the Favourites view of the client (filtered by type, newest first) is the merged watchlist of the trackers chosen. A client that lets you rename views can call it Watchlist.

**Watchlist** on a user card picks which shelves are read and written: each connected tracker offers its shelves (MDBList movies and series, Simkl movies, series and anime, AniList and MyAnimeList anime), and picking none means every connected one. A write goes to every picked shelf that takes the title's kind, so an anime lands on Simkl's anime shelf and AniList, not on the movies shelf. Entries are matched to titles by IMDb, TMDB, TVDB, Kitsu and MyAnimeList ids, so the same title on two catalogs shows one heart. The picked shelves are the favourites. A heart set or cleared through the client shows at once and stands until the shelves' cached catalogs can have caught up with it, their longest cache TTL; after that the trackers decide, so a heart cleared long ago never hides a title the tracker lists again. **This server only** shows the hearts set through this server and nothing else.

**Each shelf is read through its watchlist catalog**, the same one the addon serves: `mdblist.watchlist` (or `mdblist.watchlist.movies` and `mdblist.watchlist.series`), Simkl's Plan to Watch catalogs, AniList's Planning and MyAnimeList's Plan to Watch, and the PublicMetaDB watchlist list. The favourites are therefore as fresh as that catalog's cache: a title added or removed in the tracker's own app shows up once the catalog's cache TTL has run out, then `JELLYFIN_WATCHLIST_MEMO_TTL`. A watchlist catalog in your catalogs uses its own **Cache TTL**; one you never added uses the instance **Catalog Cache TTL**, a day by default. To see tracker-side changes sooner, add the watchlist catalog from the tracker's integration (use **Remove from Home** on it if you don't want the row) and give it a short cache TTL. With both MDBList shelves picked, the unified `mdblist.watchlist` is read in one request, unless your catalogs hold only the separate movies and series catalogs, in which case those are read so their cache is shared. **Jellyfin Playstate Sync Interval** has no effect here; it covers watched state.

**Watchlist catalogs follow the user.** A catalog that means "this account's own list" (MDBList's watchlist, favorites, up next and recommendations; Simkl's watchlists and up next; MyAnimeList's lists and suggestions; AniList's own status lists, such as Planning; PublicMetaDB's up next and watchlist) is read from the signed-in user's account when they have one, so one **Watchlist** library shows each user their own list. A user with accounts of their own does not see such catalogs for services they have not connected. Lists picked by id, your AniList custom lists, trending and discover catalogs are the same for everyone, and so are catalogs of accounts a user cannot connect, such as Trakt or TMDB, which show your lists to whoever's tags include them. When a user connects a service whose watchlist is not among the catalogs, their card offers to add it; a catalog added that way is shown only to users holding that service's account, and, while you hold it yourself, to you and to users without accounts, who read yours. A user's PublicMetaDB watchlist is read through your PublicMetaDB watchlist catalog, so they have that shelf only while it is among your catalogs.

## Playlists

Clients keep playlists with Jellyfin's standard `/Playlists` API, and each user or profile has their own. Adding a show adds its aired episodes season by season, leaving out specials unless you add that season itself. Adding a collection folder adds its films and its shows' episodes in the folder's order. An add stops where the playlist is full. A title is in a playlist once. Once a user has a playlist, a **Playlists** folder appears beside the libraries, pictured by each playlist's first title. Playlists are not shared between users.

The watch history export carries playlists, and an import puts each one in the user its profile is mapped to. A playlist of the same name there gains the titles it lacks, in order; any other is made.

## SyncPlay

SyncPlay lets devices watch together: one creates a group, others join it, and a pause, seek or skip on any of them applies to all. It works in the apps that have Jellyfin's SyncPlay: Jellyfin Web and the desktop and Android apps built on it. Recent Android TV versions have SyncPlay too, though they are untested with this server. Swiftfin, Infuse, Streamyfin and Findroid do not have it, as far as is known.

Open the SyncPlay menu in the app's header to create or join a group. A group started while something is playing starts from that title, at that position. When one member buffers mid-play, the others pause until it is ready. If it fell a little behind, it plays on and the others start again as it reaches them, rather than everyone jumping to one position. A member still not ready after 10 seconds is left behind and the group carries on; opening a title or seeking gets 30 seconds, as loading takes longer. Pressing play while the group waits starts it at once, without the members still loading. A device that loses its connection keeps its place for a minute, so a TV that drops off briefly stays in the group, and the group does not wait for it when it comes back.

A user held to an age rating cannot create or join a group, since the group's queue is shared and would play titles their limit hides.

**Who sees a group.** By default, only the users and devices of the configuration that started it. With `JELLYFIN_SYNCPLAY_SCOPE` set to `instance`, every configuration on this instance sees every group, and the names of the profiles in it. That is for a private instance shared with friends; on a public one it shows strangers what others watch.

**The same release.** Each member gets its streams from its own stream addon, so two members can be offered different releases of a title. A release with a longer intro, an extended cut or a 25 fps file plays out of step with the others, however well the group is kept in time. So in a group, the release of the first member to open or play the title is listed first for the others when their addon offers it. **Match releases in SyncPlay groups** in the Jellyfin tab turns this off for a configuration. Nothing is hidden: a member can still pick another version, at the cost of drifting from the group.

## Live TV

Live TV shows the channels of the configuration's playback addon, the one under **Playback addon URL**, in Jellyfin's Live TV section. A profile with its own playback addon gets that addon's channels. It is off until `JELLYFIN_LIVETV_ENABLED` is turned on for the instance. Nothing else has to be switched on: Live TV then appears for a profile once its playback addon lists live catalogs. A catalog is live when its type is `tv`, or when it takes the `date` extra and the addon's manifest sets `behaviorHints.epgProvider`, as Stremio defines a guide. AIOStreams' IPTV sources follow these conventions; its [addon protocol page](https://github.com/Viren070/AIOStreams/blob/main/packages/docs/content/docs/reference/addon-protocol/live-tv.mdx) describes them for addon authors.

- **Channels** are listed in the addon's order, one live catalog after another. Each carries the addon's `channelNumber`, or else its place in that list once the list has been read, and its logo. A channel from a catalog with a guide shows what is on now. An AIOStreams list is read as far as an app pages through it, to its end, as far as the memory for channel lists allows (`JELLYFIN_LIVETV_LINEUP_MB`). Other addons' lists stop at 100 pages per catalog (`JELLYFIN_LIVETV_MAX_PAGES`); a channel past that is found by search or in its group, and keeps its number, favourite mark and playback, and its guide when the catalog takes the `ids` extra. A list that takes longer than 20 seconds (`JELLYFIN_LIVETV_LIST_WAIT`) to read answers with the channels it has, and goes on from there when asked again; one that waits for what is on does so for at most 4 seconds. A read the addon refuses under its rate limit is asked for again after a few seconds.
- **Guide.** A catalog with a guide fills the Guide, Programs and Recommended tabs, with each programme's title, description, times and genres; movie, news, kids and sports marks come from the genres. The guide runs to 7 days ahead, and back as many days as the manifest's `behaviorHints.catchupDays` declares, at most 14. An addon that leaves that out gets a guide that starts today. A guide the addon is still loading is asked for again after a minute. A channel without a guide catalog shows the programmes its own details carry, once it has been opened. Programs, Recommended and programme search cover the first 100 channels that have a guide (`JELLYFIN_LIVETV_GUIDE_CHANNELS`). One request reads at most 400 guide pages, the days nearest today first. A show's page in Jellyfin Web lists its airings there over the next 24 hours.
- **Catch-up.** A programme on a channel that declares `behaviorHints.catchupDays` plays from its start when it began within those days. Any other programme plays its channel live.
- **Search** finds channels by every word of their name, through the search of each catalog that offers one, or across the first 5,000 channels of one that does not. Where a search fails, the channels listed so far, or within a few seconds, are matched by name. An exact channel number comes first. Programme searches match titles airing in the next 24 hours.
- **Favourites.** Mark a channel as a favourite to filter by favourites or list them first. Users that share history share their channel favourites, as they share the watchlist. Channel favourites are not part of the watch history export.
- **Nothing is recorded.** Watching a channel sends nothing to any tracker and adds nothing to Continue Watching, the played marks, the dashboard or the year review.
- **Picked groups.** Where the playback addon has channel groups, each person's Jellyfin settings in the **People** tab pick the groups they get, in lists, the guide and programmes. **Only these groups** holds search, opening, favourites and the groups menu to them as well; it is on for a person with a content rating until it is turned off, and off for anyone else. The limit is by channel, not by programme: a channel in a picked group may still air something unsuitable, and viewing hours apply. A channel the addon adds to a picked group comes with it. A pick counts for the addon it was made from.
- **Limits.** A user held to an age rating gets no Live TV until groups are picked for them, since channels carry no rating. Viewing hours apply to channels as to titles, and channels cannot be downloaded.
- **Playback.** Streams are played directly from the addon, as titles are. A client that cannot play a channel's format, such as raw MPEG-TS in a browser, shows its own playback error.
- **Not offered:** recordings, timers, tuners, M3U playlists and XMLTV guides.
- **AIOStreams' apps** show Live TV from this server too, with their guide when a catalog has one, catch-up marks on programmes that play from their start, and the channel groups: the options of each catalog's `genre` extra, shared by name across catalogs. Other Jellyfin apps get each channel's groups as its `Genres`, and those that group channels by them, such as Odin, build the groups from the whole list.

`JELLYFIN_LIVETV_ENABLED` turns Live TV on or off for every configuration. The settings table under [Settings](#settings) lists the limits on what Live TV reads and holds.

## AIOMetadata inside AIOStreams' Jellyfin server

AIOStreams has a Jellyfin server of its own. In that setup the client signs in to AIOStreams, not to this addon, and AIOMetadata is one of the addons installed in it, supplying the catalogs and title pages. Nothing in this guide's sign-in, users or shelves sections applies then; AIOStreams builds those. What AIOMetadata still does is the tracking, through two resources it declares in its manifest once **It counts as watched** in the **Watch Tracking** tab is set to **When it's finished**, with **Jellyfin apps** on:

- **playback.** AIOStreams sends the plays its clients report as start, stop, mark-played and mark-unplayed events, with the title known under every id it holds, so a show keyed on MyAnimeList with episodes keyed on Kitsu is still recorded once. A stop past the trackers' 80 percent counts as a watch; an earlier one is a resume point. Each event is reported to every tracker with watch tracking on, the same way a play through this addon's own server is. A repeated event within `PLAYBACK_MARK_REPEAT_WINDOW` is an echo and dropped.
- **watch_state.** AIOStreams reads back what the trackers and this addon hold, so its Continue Watching reflects other devices. The answer is the same merged view this addon's own resume shelf uses, following the **Trackers** pick, newest first, `WATCH_STATE_PULL_ITEMS` titles at a time, and may be reused for `WATCH_STATE_PULL_TTL` seconds before AIOStreams asks again. The watched films and episodes, Next Up and drops come from the tracker the shelves read, or from this server's own records under **This server only** or with no tracker connected. Every id a title is known by is listed, so AIOStreams matches whichever its titles carry. A list past `WATCH_STATE_PULL_MAX_WATCHED` ids is left out, so AIOStreams keeps what it already has instead of refusing the whole answer.

**Several people on AIOStreams' server.** Once the configuration has a user card, or a name under **Also known as (AIOStreams and other apps)** on your own card, the manifest tells AIOStreams it may name the viewer (`watchState.viewers`). An event carrying a `viewer`, or a read asking `?viewer=`, is matched to a user here by name, case aside: your own user's name, a user card's name, or one of the names listed under **Also known as (AIOStreams and other apps)** on a card. A matched user's plays, marks, drops and hearts go to their own accounts, and the read answers from their accounts and picks, as on this addon's own server. The handoff keeps no positions of its own, so the plays of a user without accounts are accepted and recorded nowhere; AIOStreams keeps their Continue Watching. An event without a viewer is yours, as before, and so is every event while the configuration has no user cards or AIOStreams names. Otherwise an event naming nobody here is refused and recorded nowhere, so a family member without a card never lands on your trackers; the log shows the name. Anyone holding the install URL can act as any user through these two resources, the same trust the URL already carried for yours.

**Catalogs follow the user too.** AIOStreams passes the query of an addon's URL on to every read, so a manifest, catalog or collection read asking `?viewer=` is matched the same way as the two resources above. The matched user gets the Recommendations rows built from their own history and picks, the catalogs their tags select (a user without tags keeps the install URL's `tag`, and any rating cap it carries), and account-bound catalogs from their own accounts; a catalog only someone else's account can serve is left out of their manifest and answers empty. One install of AIOMetadata is enough for the whole household: in each user's AIOStreams variant, set this addon's preset `manifestUrl` to the install URL with `?viewer=<name>` added:

```
set presets[<this addon's preset>].options.manifestUrl = "https://<your host>/stremio/<uuid>/manifest.json?viewer=<name>"
```

Installing a second copy of the addon for the other person instead would show both users' rows side by side. A read without a viewer is yours, as before, and so is every read while the configuration has no user cards or AIOStreams names. A read naming nobody here is refused with "Unknown viewer" and the log shows the name. As with the two resources above, anyone holding the install URL can read as any user this way.

AIOStreams sends and reads these only with its `WATCH_STATE_HANDOFF_ENABLED` switched on. With **It counts as watched** left on **When it's opened**, or **Jellyfin apps** switched off, neither resource is declared and AIOStreams records nothing through this addon; opening a title is then the only signal, as for any other client.

Running both servers at once is fine: a client on this addon's server plays through AIOStreams as a plain stream addon, which is not a session AIOStreams reports, so a play is recorded once, by whichever server the client signed in to.

## Stremio

Stremio sends add-ons the plays, pauses and stops of its player, and the watched marks and library changes you make. With **It counts as watched** set to **When it's finished** and **Addon apps** switched on, the manifest declares the `player` and `library` resources and AIOMetadata records them the way it records a play on its own Jellyfin server: in the user's play-state table first, so Continue Watching, the ticks and Next Up here show it at once, and then on every tracker with watch tracking on.

- **Reinstall once.** Stremio keeps the manifest it installed and does not refresh it for third-party add-ons, so it sends nothing until the addon is reinstalled after the switch is turned on. Saving raises the reinstall prompt, and the switch shows **Reinstall required** until a manifest declaring the events has been fetched, then **No playback from Stremio yet** until the first event arrives.
- **Watched.** A stop at or past the user's watched point (`JELLYFIN_PLAYED_THRESHOLD`, 80 unless the user's **Watched after** is changed) counts as a watch; an earlier one keeps the position as a resume point. Stremio ticks a title at 70 percent itself, so a stop between the two shows watched in Stremio and as a resume point on the trackers. A season or a whole series marked in Stremio is recorded as one mark.
- **Library.** With **Sync Stremio library with watchlists** on, adding a title to the Stremio library adds it to the user's watchlist here and on their trackers, and removing it removes it. Titles Stremio keeps only because they were played are not part of this.
- **Several people.** Each Stremio profile picks its own add-ons, so each installs its own link. Your own profile uses the plain install link; for a user card, use that user's link under **Stremio install links** in **Configuration**, which adds `?viewer=` with the card's id. That profile's plays then go to that user's table and accounts, and its catalogs follow the user, as on this addon's own server. A link naming a card that no longer exists is refused, so its plays never land on yours.
- **Repeats.** Two installs of the same configuration in one profile both receive every event; a repeat of the last event for the same title within `STREMIO_EVENT_DEDUPE_SECONDS` (60) is dropped.

**When it's opened** stays available for clients that report neither way: they ask the addon for subtitles when a title opens, and that request is recorded as a watch.

## Artwork and appearance

Posters, backdrops and logos are the ones the configuration already serves. With the [image cache](image-cache.md) on, **Bring Posters to 2:3** (`POSTER_CACHE_SHAPE_POSTERS`, on by default) brings a poster that is not roughly 2:3 to shape before it is stored: a slightly off one is cropped, a landscape one is placed over a blurred fill. This matters in clients that lay posters on a fixed grid, where one wide image otherwise overlaps its neighbours. Without the cache the same shaping is done as the poster is served.

`JELLYFIN_CUSTOM_CSS` is the server's custom CSS, applied by Jellyfin web clients and by the AIOStreams apps. A theme is one line, an `@import` of its stylesheet.

The two are built differently, so a theme made for one can look wrong in the other. To style both, put the rules for each in this one setting; the [AIOStreams CSS reference](https://aiostreams.org/reference/web-app-css/) lists what its apps can style. In those apps each person's own CSS applies on top, and anyone can turn the server's off under **Settings → Theme**.

## Settings

All of these are in the dashboard under **Server**, or as environment variables, unless marked environment-only.

### Server

| Setting | Default | What it does |
|---|---|---|
| `JELLYFIN_API_ENABLED` | `false` | Serve the Jellyfin API at `/jellyfin/<configuration>`. |
| `JELLYFIN_PICTURE_UPLOADS_ENABLED` | `false` | Let people upload profile pictures, kept in this server's database. Leave it off on a public server. Switching it off hides pictures already uploaded without deleting them. |
| `JELLYFIN_CUSTOM_CSS` | | CSS for Jellyfin web clients and the AIOStreams apps. |
| `JELLYFIN_TOKEN_TTL` (env) | `2592000` | How long a sign-in lasts unused, in seconds. |
| `JELLYFIN_INVITE_DAYS` | `3` | How many days an unused invite link stays open. |
| `JELLYFIN_QUICK_CONNECT_TTL` (env) | `600` | How long a Quick Connect code is valid. |
| `JELLYFIN_LIBRARY_DESCENDANTS_ENABLED` | `false` | List every aired season and episode of a series library when an app asks for them across the whole library, as Infuse's Library Mode does. The first such request reads the details of every show in the library, so leave it off on a public instance. |
| `JELLYFIN_LIBRARY_DESCENDANTS_MAX_SHOWS` | `500` | Shows per library, from its start, whose seasons and episodes are listed that way. Infuse leaves out the shows past it. |
| `JELLYFIN_CATALOG_MIN_PAGE` | `10` | A catalog page shorter than this is the last one, so short lists are not asked for pages they do not have. |
| `JELLYFIN_SHELF_META_CONCURRENCY` | `4` | Titles the Continue Watching and Next Up shelves fetch metadata for at once. A cold anime title costs several requests, and MyAnimeList blocks a burst. |
| `JELLYFIN_LIVETV_ENABLED` | `false` | Show each playback addon's live channels as Live TV. Off hides Live TV everywhere. |
| `JELLYFIN_LIVETV_MANIFEST_TTL` | `600` | How long a playback addon's manifest is kept before Live TV reads it again. A live source, channel group or guide added to the addon shows up within this. |
| `JELLYFIN_LIVETV_MANIFEST_MB` | `64` | Memory for the playback addons' manifests Live TV reads, and as much again for those recalled after a restart. Takes effect after a restart. |
| `JELLYFIN_LIVETV_LINEUP_MB` | `256` | Memory for the channel lists held. One playback addon gets at most a quarter of it. Takes effect after a restart. |
| `JELLYFIN_LIVETV_LINEUP_TTL` | `3600` | How long a channel list is kept before it is read again. |
| `JELLYFIN_LIVETV_MAX_PAGES` | `100` | Pages of a live catalog read into the channel list for addons other than AIOStreams, whose lists run to their end. Also the most of a list that looking up a channel reads. |
| `JELLYFIN_LIVETV_LIST_WAIT` | `20` | How long a request waits for a channel list still being read before it answers with the channels it has. |
| `JELLYFIN_LIVETV_GUIDE_MB` | `128` | Memory for the guide pages held. Takes effect after a restart. |
| `JELLYFIN_LIVETV_GUIDE_TTL` | `1800` | How long a guide page is kept before it is read again. |
| `JELLYFIN_LIVETV_GUIDE_CHANNELS` | `100` | Channels with a guide that Programs, Recommended and programme search cover when an app names none. |
| `JELLYFIN_LIVETV_IMAGE_CACHE_MAX` | `20000` | Channels' and programmes' artwork URLs held in memory, apart from the titles' artwork. Takes effect after a restart. |
| `JELLYFIN_SYNCPLAY_ENABLED` | `true` | Offer SyncPlay to the apps that support it. Off hides it in those apps. |
| `JELLYFIN_SYNCPLAY_SCOPE` | `configuration` | Who sees a SyncPlay group: the users of the configuration that started it, or with `instance` everyone on this instance. |
| `JELLYFIN_SYNCPLAY_MAX_GROUPS` | `1000` | The most SyncPlay groups held at once; creating one past it is refused until another ends. |

### Playback

| Setting | Default | What it does |
|---|---|---|
| `JELLYFIN_STREAM_USER_AGENT` | | User agent sent to the stream addon. AIOStreams attaches parsed release data only for one it recognises. |
| `JELLYFIN_RESOLVE_ON_OPEN` | `user` | Whether a title opens with its versions resolved: `user` (each configuration's switch, off by default), `always`, or `never`. |
| `JELLYFIN_STREAM_TIMEOUT_MS` (env) | `15000` | How long a stream request may take. |
| `JELLYFIN_STREAM_CACHE_TTL` (env) | `180` | How long a title's stream list is reused, in seconds. |
| `JELLYFIN_MAX_MEDIA_SOURCES` (env) | `50` | The most versions offered for a title. |
| `JELLYFIN_MAX_TRAILERS` (env) | `8` | The most trailers offered for a title. |
| `TRAILER_ADDON_TIMEOUT_MS`, `TRAILER_ADDON_TTL`, `TRAILER_ADDON_EMPTY_TTL` | | How long a trailer addon may take, how long its answer is kept, how long a miss is left alone. |
| `JELLYFIN_SEGMENTS_TTL` | `604800` | How long an episode's skip markers are kept, found or not. |
| `JELLYFIN_THEME_SONGS_TTL` | `604800` | How long an anime's theme song is kept, found or not. |
| `JELLYFIN_THEME_INDEX_TTL` | `86400` | How long a linked theme song file is used before it is checked for changes. |
| `JELLYFIN_THEME_INDEX_MAX_MB` | `40` | The largest theme song file the server reads. |
| `JELLYFIN_THEME_SONGS_THROUGH_SERVER` | `false` | Whether theme songs are passed on through this server instead of apps loading them from AnimeThemes. |
| `ANIMETHEMES_TIMEOUT_MS` | `5000` | How long a theme song lookup may take. |
| `ANIMETHEMES_BASE_URL` | | The full GraphQL address of a mirror or self-hosted instance in place of the public API. |
| `INTRODB_TIMEOUT_MS`, `ANISKIP_TIMEOUT_MS` | `5000` | How long a skip marker lookup on IntroDB or AniSkip may take. |
| `INTRODB_BASE_URL`, `ANISKIP_BASE_URL` | | A mirror or self-hosted instance in place of the public API. |

### Subtitles

| Setting | Default | What it does |
|---|---|---|
| `JELLYFIN_SUBTITLES_PER_LANGUAGE` | `3` | Subtitle files offered per language. |
| `JELLYFIN_SUBTITLES_PER_PREFERRED_LANGUAGE` | `10` | Subtitle files offered for each subtitle language the profile chose in its client. |
| `JELLYFIN_SUBTITLES_MAX` | `40` | Subtitle files offered across all languages. |
| `JELLYFIN_SUBTITLE_TTL` | `3600` | How long the subtitles found for a file, and their converted text, are kept. |
| `JELLYFIN_SUBTITLE_FETCH_TIMEOUT_MS` | `15000` | How long a subtitle file, or an addon's search, may take. |
| `JELLYFIN_SUBTITLE_BODY_CACHE_MB` | `64` | Memory held for converted subtitle text. |

### Watch history

| Setting | Default | What it does |
|---|---|---|
| `JELLYFIN_PLAYED_THRESHOLD` | `80` | Share of the runtime a stop must reach to mark a title played. The trackers mark a watch at 80, so a higher value leaves a title finished on them yet still resumable here. |
| `JELLYFIN_PROGRESS_WRITE_INTERVAL` | `60` | Seconds between position writes while playing. `0` writes on pause and stop only. |
| `PLAYBACK_MARK_REPEAT_WINDOW` | `300` | A repeated mark within this window is not sent to the trackers again. |
| `JELLYFIN_PLAYSTATE_SYNC_INTERVAL` | `1800` | Seconds between pulls of tracker state into the playstate table. |
| `JELLYFIN_PLAYSTATE_SYNC_DELAY` (env) | `120` | Seconds after boot before the first pull. |
| `JELLYFIN_PLAYSTATE_SYNC_ACTIVE_HOURS` | `48` | Only configurations a client signed in to within this many hours are pulled; 0 pulls all seen within the active days. |
| `JELLYFIN_PLAYSTATE_SYNC_CONCURRENCY` | `3` | Configurations a pull works on at once. |
| `JELLYFIN_PLAYSTATE_SYNC_BUDGET` | `600` | Seconds one pull may run; what it does not reach follows a minute later. |
| `JELLYFIN_PLAYSTATE_SYNC_USER_TIMEOUT` | `120` | Seconds a pull waits on one configuration before moving on. |
| `JELLYFIN_WATCHED_REFRESH` | `30` | How old the watched state a request answers from may be before a refresh from the tracker follows behind it. |
| `JELLYFIN_RESUME_TTL` (env) | `60` | How long paused positions read from a tracker are kept before its activity is checked; PublicMetaDB's are read again after this. |
| `JELLYFIN_RESUME_MAX_AGE` | `21600` | The longest Simkl's or MDBList's paused positions are kept while their activity shows no change. |
| `JELLYFIN_RESUME_TIMEOUT_MS` (env) | `10000` | How long a tracker read may take. |
| `JELLYFIN_NEXTUP_MDBLIST_PAGES` | `5` | Pages of a hundred read from MDBList's Up Next. |
| `JELLYFIN_NEXTUP_OWN_DAYS` | `120` | How far back Next Up looks for episodes finished through this server. |
| `JELLYFIN_NEXTUP_SEQUEL_DAYS` | `120` | How recently a Simkl anime season must have been finished, or its next one begun, for Next Up to offer the next one. |
| `JELLYFIN_UPCOMING_DAYS` | `90` | How far ahead Upcoming looks. |
| `JELLYFIN_UPCOMING_TTL` | `21600` | How long the list of followed shows is kept. |
| `JELLYFIN_UPCOMING_LOCAL_SHOWS` | `60` | Shows known only from local plays checked for an upcoming episode. |
| `JELLYFIN_UPCOMING_WATCHLIST_LIMIT` (env) | `100` | Watchlist shows checked for an upcoming episode, and watchlist films for a release date. |
| `JELLYFIN_POPULAR_RELEASES_TTL` | `86400` | How long a month of popular film releases is kept. |
| `JELLYFIN_POPULAR_RELEASES_MIN_POPULARITY` | `20` | The lowest TMDB popularity a film needs to be added to a calendar as a popular release. |
| `JELLYFIN_WATCHLIST_MEMO_TTL` | `60` | How long the merged watchlist counts as fresh after a read, on top of the watchlist catalogs' cache. |
| `JELLYFIN_WATCHLIST_HELD_TTL` | `21600` | How long a watchlist past its memo still answers item favourite flags while it is read again. |
| `JELLYFIN_WATCHLIST_MEMORY_MB` | `32` | Memory held for tracker watchlists across all configurations. |
| `JELLYFIN_PLAYLISTS_MAX` | `200` | Playlists each user or profile can make. |
| `JELLYFIN_PLAYLIST_ITEMS_MAX` | `1000` | Titles one playlist holds; a show or season added counts each episode. |
| `JELLYFIN_PLAYLIST_BUILD_CONCURRENCY` | `6` | Titles of a playlist page, or playlists in the list, built at once. |
| `JELLYFIN_PLAYLIST_COVER_TTL` | `21600` | How long a playlist's picture is held before it is read again; a new first title is read at once. |
| `WATCH_STATE_PULL_TTL` | `300` | How long a front end reading watch state from the addon may reuse an answer. |
| `WATCH_STATE_PULL_ITEMS` | `100` | In-progress titles a watch state read returns. |
| `WATCH_STATE_PULL_MAX_WATCHED` | `50000` | The most ids a watch state read lists for watched films, episodes, drops or the watchlist; a longer list is left out. Keep it at or under the reader's own limit. |

## Client notes

Clients differ in what they ask for, and a few things are worth knowing when a row looks short or a button is missing.

- **Latest rows** are asked without paging. A client that asks for twenty on the home screen and fifty when the library is opened shows at most that many, whatever the catalog holds; open the library itself to browse it all.
- **Next Up** with resumable episodes excluded, as some clients ask, shows only episodes not yet started; a half-watched one is in Continue Watching instead.
- **Upcoming** has no window parameter in the Jellyfin API; `JELLYFIN_UPCOMING_DAYS` sets it server-side.
- **Favourites** is the watchlist. Not every client offers a remove-from-favourites action on every screen; the title page's heart is the reliable place.
- **Playlists** are not served. A client that offers to play a favourite rather than open it is treating the row as a playlist; use the Favourites view.
- **Infuse** in Library Mode asks a whole library for its episodes and hides every show that has none, so its TV libraries stay empty until `JELLYFIN_LIBRARY_DESCENDANTS_ENABLED` is on. The first sync of a large library can then take minutes while its shows are read, and an app that gives up finds the read further along when it syncs again. Browsing through Files works either way.
- **Web clients** cache the server's views; a library that was just tagged away or added appears after a reload.
- **AIOStreams' web app** finds more to offer on this server than on plain Jellyfin: the server logo and a link to your configuration, switching between users, marking a show watched up to an episode in one step, dropping a show, the stream addon's own name and description for each version, and looking the versions up again. Its version search, quick filters and badges can also read a version's file name, and with AIOStreams as the stream addon its resolution, quality, tags, languages, release group, indexer, service, SeaDex mark and matched expressions. Switching to a user with a PIN asks for it.
- **Settings for everyone.** In AIOStreams' app the main user gets **Settings for** at the top of **Settings**, once there is another user. **Everyone** holds defaults for the app's settings and for the audio and subtitle settings, and picking a user changes theirs. A user's own choice wins over everyone's. Other Jellyfin clients start on everyone's audio and subtitle settings too. Audio and subtitle settings saved before this existed count as the user's own only where they differ from Jellyfin's defaults. Users who share the main user's history follow everyone's settings but are not listed. Anyone signed in can switch to a main user without a PIN, so set one to keep these settings to yourself. Someone signed in with their own password is asked for a password instead.

## Troubleshooting

**The Jellyfin tab is missing from the configuration page.** `JELLYFIN_API_ENABLED` is off, or the page was loaded before it was switched on.

**A client says the server is unavailable right after signing in.** Usually a tracker read that failed while building the first shelves. The log, filtered by the configuration id, names the tracker and the status: `401` is a wrong or revoked key or token, `429` is the tracker's rate limit, and both are retried on the next request.

**A play was not recorded on one tracker.** Check the three conditions under [What the server records](#what-the-server-records): the service must be connected, its switch in the **Watch Tracking** tab must be on for that media type, and the play must have gone through this server or AIOStreams' handoff. A tracker that was connected after the play, or whose switch is off, has no way to hear about it; the log filtered by the configuration id shows each event as it arrives and any tracker that refused it. A user that is not you writes only to accounts connected on their own card.

**AIOStreams plays are refused with "Unknown viewer".** AIOStreams named a user this configuration does not have. Add a user with that name, or add the name under **Also known as (AIOStreams and other apps)** on the right card, and save.

**A user's plays stopped reaching their tracker.** Their token was revoked or expired on the tracker's side; the log filtered by the configuration id names the user and the status. Disconnect and connect the account again on their card.

**A finished episode stays in Continue Watching with a few minutes left.** The client's last position fell short of the threshold against the runtime the server knows. That runtime comes from the metadata unless the client or the stream addon reported the file's own length, and a file that cuts the credits ends a few percent early by the metadata's count. Setting the stream addon's user agent so it reports durations fixes the count; `JELLYFIN_PLAYED_THRESHOLD` moves the line.

**Continue Watching lost titles.** Trackers expire paused sessions, and MDBList completes a session that was started but never stopped; a title played here keeps its position in the playstate table regardless. Check the tracker's own site first: if the title is gone there, it is gone from the shelf.

**A show sits at episode one in Next Up although it was never started.** On Simkl, only shows in Watching are offered; move the show out of Plan to Watch on Simkl or start it. On MDBList, Next Up is MDBList's own list.

**Watched ticks are missing after switching trackers.** A tracker read for the first time is copied in full before its ticks show, which for a large MDBList or PublicMetaDB history can take a minute; later reads only fetch what changed.

**"No watched history"** in the log at debug level is not an error; the tracker has nothing yet.

**Posters overlap in a grid.** One of them is landscape. Make sure **Bring Posters to 2:3** is on in the image cache settings, or switch the poster source for that title's provider.

**A title opens but the version list holds no real version.** When the addon was asked and had nothing, the first entry of the picker says why: `Stream addon answered 403: check the addon URL` means the URL in the Playback field is not an install URL the addon accepts from a server (an addon's internal manifest URL, for instance); `401` or `400` is a wrong UUID or password in that URL; `404` is a URL that is not a stream addon at all; `Stream addon not reachable` or `did not answer within 15s` is a network or timeout problem; `No streams found for this title` is the addon's own empty answer. Opening the picker again retries, and the log shows the addon's answer.

**Subtitles from a subtitle addon do not appear.** The addon must declare a subtitle resource in its manifest and be part of this configuration. Anime titles are also asked under their IMDb id; a title with no IMDb mapping gets only the subtitles its stream carries.
