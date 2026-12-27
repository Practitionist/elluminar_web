# ADR 0032: Uploaded lessons and class recordings on Cloudflare Stream

- **Status**: The host, no copy protection, where classes and calls happen: accepted on 2026-12-27 by the owner. "Decided by engineering" and the rules for recordings wait for the owner.
- **Date**: 2026-12-27
- **Author**: Platform engineering
- **Related**: supersedes [0011](0011-fermion-parked.md); [0007](0007-postgres-as-the-queue.md), [0024](0024-due-dates.md), [Security](../start-here/06-security.md), issue #45

## Context

A teacher could only paste the address of a video file kept somewhere else. Anyone with that address can watch it, and there were no captions. The unused code of an earlier supplier was still there. Issue #45 had decided on Bunny Stream.

## Decision

**The owner's decisions.**

| Topic | Decision |
|---|---|
| Host | Cloudflare Stream instead of Bunny, for uploaded lessons and for recordings of live classes |
| Live classes | Stay on Google Meet, Zoom or Teams. The teacher records there and uploads the file |
| Mentor calls and kickoffs | Never recorded |
| Copy protection (DRM) | None |

**One module.** `src/lib/video/host.ts` says what the app needs from a host, and only `src/lib/video/cloudflare-stream.ts` knows the vendor. Uploads use tus and playback uses HLS, two open standards, so the uploader and the player are ours and stay when the host changes. Without keys, uploading is hidden and pasted links work as before.

**The host is asked, never believed.** A webhook, the open editor and the 15-minute sweep all call `syncVideo`, which reads the video at the host. A lesson gets a video only when it is ready and private. Until then it keeps the one it has, so replacing a video never leaves students without one.

**Addresses after the access check.** They are signed for one video and last for its length plus an hour, six hours at most. The player gets new ones before they end, with the access checked again. Team, platform staff, students with access and an unlocked lesson, and anyone for a free preview of a course on sale can watch. (At first only people who were signed in; visitors since the course editor, issue #48.)

**Staff see it.** A new, replaced or removed video and every change of captions are on the staff list of changes, under the name of the uploader. A video that becomes ready while staff read a course makes them read again before they approve it. Automatic captions are listed when they are asked for, not when the host has written them. Staff play uploaded videos on the course's page in the admin area. When a course is taken off sale, its students keep watching and its free previews stop; an address made before ends by itself.

**Nothing is stored for nobody.** A video that is replaced, removed or belonged to a deleted lesson is deleted at the host and then here. An upload not finished after a day is given up.

## Recordings of classes: proposed, switched off

Meet and Zoom record everyone in the room, and we can't leave one person out. A consent that is needed to attend a paid class would not be free. So:

1. The studio says **before** the class that it is recorded, until students can start to join. They are told, and the class can't get a recording otherwise.
2. When joining, each student reads what is recorded, who sees it and how long, and says yes or no. **Either answer lets them in.** The notice says how to stay out of the recording. The answer is kept for that class with the exact text (`ConsentRecord`).
3. After the class the teacher sees who did not agree, by name, watches the recording, cuts these people out and confirms it. Then the file can be uploaded.
4. Only students of that cohort with open access, the studio's team and platform staff can watch it. A self-paced student of the same course can't.
5. Taking back a yes hides the recording at once, until the studio has checked again or uploaded a cut version. The check is refused when somebody said no after the page of whoever checks was opened (`markRecordingChecked`).
6. It is deleted 90 days after the cohort ends.

**Example.** Ravi says no and stays silent with his camera off. The teacher's list shows his name; she sees that he doesn't appear and uploads the file. A month later Asha, who asked a question, takes back her yes. The recording disappears for everyone. The teacher cuts out her question and uploads it again.

## Decided by engineering, waiting for the owner

1. **Limits.** 10 GB and 4 hours for one video; 3,000 minutes for a studio and a warning at 80% of 20,000 minutes watched in a month. Staff change the last two on the Company page. Passing the monthly number stops nothing: students have paid.
2. **Automatic captions in English only.** The host can't write captions in any other Indian language. For those a file is uploaded.
3. **A deleted lesson loses its video for good**, also when the lesson is only archived because students have used it.
4. **Lessons can embed only listed sites** (`src/lib/learning/embed-hosts.ts`). Before, any address could be saved and the browser blocked all of them.

## How others do it

- Cloudflare's documentation: [direct uploads](https://developers.cloudflare.com/stream/uploading-videos/direct-creator-uploads/) over 200 MB must use tus and reserve storage for the longest length allowed; [signed addresses](https://developers.cloudflare.com/stream/viewing-videos/securing-your-stream/) last 24 hours at most; [webhooks](https://developers.cloudflare.com/stream/manage-video-library/using-webhooks/) have one address per account and are signed with a time; [generated captions](https://developers.cloudflare.com/stream/edit-videos/adding-captions/) exist for 12 languages; what a player [loads ahead is billed](https://developers.cloudflare.com/stream/pricing/) as watched.
- A sibling product of ours that takes large uploads: bind a resumed upload to the same file, keep the network out of transactions, and let the server look at the stored file instead of trusting the browser.

Read on 27 December 2026. How Indian course platforms handle recordings was not researched; the rules above follow from our own consent rules.

## Rejected

- **The host's own player.** It needs a script of the host on our pages, and another player with another host.
- **Tokens from the host for each view.** A request for each play, limited to about a thousand a day. We sign ourselves.
- **Attaching a video when it is uploaded.** Students would see "being prepared" where a video was.
- **Recording only if everyone agrees.** One person could take the recording from all, and would be asked why.
- **A recording as a lesson.** Everyone in the course would see it, not only the cohort.

## Consequences

- Someone with access can still record the screen, or share an address for some hours.
- Watching costs money for each minute, and nothing stops it by itself.
- One webhook address per account: every deployment besides production relies on asking.
- Nothing has run against a real account.

## Revisit when

There are about 150 active students (cost), recordings turn out to be passed around (copy protection), or a course in an Indian language needs automatic captions.
