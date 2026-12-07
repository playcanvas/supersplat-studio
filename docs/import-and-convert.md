# Importing and converting splats: layout and flow

Status: layout agreed (2026-12-07), with the decisions at the end. Built: the import dialog (+ Splat and dropping files on a project), the Convert screen (from the start screen, or handed a project's files), and resume on the start screen. One change from the layout below: in an import with conversions, files used as is are copied in straight away but added when the project reopens, so the project closes with its folder in step. Since then, folder projects write each change as it's made (no Save), so "the project saves" below means its last changes are written.

## The problem

Bringing a splat into an experience can mean three different amounts of work:

- **Use as is:** copy a file in. Seconds.
- **Convert to SOG:** compress a PLY into one smaller file. GPU k-means; quick for a small capture, minutes and gigabytes for a large one.
- **Convert to streamed SOG:** decimate into detail levels and write them as chunks. Minutes to an hour, several gigabytes of memory and disk, and the GPU busy throughout.

Collision (voxels for walking and fly collision, optionally a mesh) is the same kind of heavy job.

The heavy jobs can't share a tab with a running viewer: the viewer holds its own GPU memory and keeps rendering, and both slow down or run out of memory. People also want to convert without making an experience at all.

## What superspl.at's converter teaches

superspl.at has a Convert page with two tabs (`super-splat-server/app/routes/convert*.tsx`). It works well, but asks too much:

- The **Streamed SOG** tab asks for a source file **and** a separate working folder, folder or zip output, and whether to keep work files. It shows a list of resumable jobs, four estimates (levels, disk, memory, output) and a run screen with a row per detail level and pause, cancel and resume.
- The **Convert** tab exposes splat-transform's operations directly: per-file translate, rotate and scale, NaN removal, SH bands, box and sphere filters, a console and a data summary.

Most of these are the tool's mechanics, not choices a person needs to make. The engine underneath (splat-transform's `write-sog`, `write-lod`, `write-voxel`, `collision-glb`, and the job runner that resumes after a reload) is what Studio should reuse. The screens are what it should not copy.

## Proposal: three places, one at a time

Studio already has one project open at a time, and closes it to go back to the start screen. Converting becomes a third place beside those two, so the GPU and memory belong to whichever one is open.

```
            ┌──────────────┐
            │ Start screen │
            └──┬────────┬──┘
     open/new  │        │  convert files
               ▼        ▼
       ┌─────────┐    ┌─────────┐
       │ Project │───▶│ Convert │   heavy jobs: the project saves and closes,
       │ edit ▸  │◀───│         │   Convert runs them, the project reopens
       │ play    │    └─────────┘   with the results in it
       └─────────┘
```

### Start screen

```
┌───────────────────────────────────────────────────────────────┐
│ SuperSplat Studio                                             │
├───────────────────────────────────────────────────────────────┤
│                                                               │
│   [ Open folder ]   [ New experience ]   [ Convert files ]    │
│                                                               │
│   Recent                                                      │
│     museum-tour                                    2 days ago │
│     garden                                         last week  │
│                                                               │
│   ⚠ Unfinished conversion: lobby.ply → streamed SOG  [Resume] │
└───────────────────────────────────────────────────────────────┘
```

An unfinished conversion (the tab closed, the machine slept) is offered here, once, rather than as a list on the convert screen.

### Project: the import dialog

Dropping files on a project, or + Splat, opens one small dialog instead of copying straight away:

```
┌ Import 2 splats ──────────────────────────────────────────────┐
│                                                               │
│  lobby.ply      2.1 GB · 9.4 M gaussians                      │
│     ( ) As is   ( ) SOG   (•) Streamed SOG  ← recommended     │
│                                                               │
│  chair.ply      48 MB · 0.2 M gaussians                       │
│     ( ) As is   (•) SOG   ( ) Streamed SOG                    │
│                                                               │
│  Converting needs the whole machine: Studio saves the         │
│  project, closes it to convert (about 25 min, 6 GB of         │
│  memory), and reopens it with the results.                    │
│                                                [Cancel] [Import]│
└───────────────────────────────────────────────────────────────┘
```

- **One choice per file**, with a default from its size. Small files default to SOG; files over a few million gaussians default to streamed SOG; files already .sog, .spz or .lcc2 default to as is.
- **One line of cost**, shown only when something will be converted. No separate estimates for disk, memory and output.
- **No folder questions:** the output goes into the project folder. A streamed SOG is a subfolder (`lobby/lod-meta.json`) and a SOG is a file. The source file is read where it was dropped and is never copied into the project.
- **As is runs in place:** the file is copied in, the dialog closes and the splats appear.
- **Any conversion runs in Convert,** including SOG for a small file, so compression options can live in one place later. Studio saves and closes the project, converts, and reopens the project with the new splats on new nodes, as + Splat does today.
- **Files that are only used as is** in the same import are added before the project closes.

### Convert

The same screen serves both cases: a project's heavy jobs, and someone converting files with no project.

```
┌───────────────────────────────────────────────────────────────┐
│ SuperSplat Studio · Convert                  [← Back to start]│
├───────────────────────────────────────────────────────────────┤
│                                                               │
│  lobby.ply → streamed SOG                                     │
│  ████████████████████░░░░░░░░░░░░  58%   about 11 min left    │
│  Building detail level 3 of 5                                 │
│                                         [Pause] [Cancel]      │
│                                                               │
│  Then                                                         │
│    chair.ply → SOG                                 waiting    │
│                                                               │
│  When these finish, museum-tour reopens with them.            │
└───────────────────────────────────────────────────────────────┘
```

- **One progress bar per job**, a line saying what it's doing and the time left. There's no row per detail level.
- **Pause and Cancel.** A paused or interrupted job resumes from its last finished stage, as superspl.at's does, offered on the start screen.
- **Compression options,** when they come, live here, on each job before it starts, not in the import dialog.

With no project, the screen starts empty:

```
│  Drop splat files here, or [Choose files]                     │
│                                                               │
│  lobby.ply   2.1 GB · 9.4 M     → (•) Streamed SOG ( ) SOG    │
│  Save to:  ~/Captures/lobby/                    [Change]      │
│                                                      [Convert]│
```

- **One "Save to" folder** for the batch, defaulting to the last one used. Work files go in a hidden subfolder there and are removed when the job finishes.
- **When it's done:** Show in folder, Convert more, or Make an experience from it. The last option starts New experience with the result already chosen.

### What stays out

- **Zip output:** that's for upload, and belongs with publishing.
- **Keep work files, the per-level step list, the console and the data summary:** they're tool mechanics. They can live behind a "Details" disclosure if they're ever needed.
- **Translate, rotate, scale and filters at conversion time:** Studio places splats with nodes. Cleaning and cropping belong in the SuperSplat editor.

## Decisions (2026-12-07)

1. **Three places:** start screen, project, convert, one open at a time.
2. **Every conversion goes through Convert,** SOG included, so compression options can be added there. Import itself only copies (as is) or hands files to Convert.
3. **Collision is left out for now.** It will come later as an action on a splat (right-click, or similar), running through Convert.
4. **The source is not kept:** conversion reads the file where it was dropped or picked, and only the result goes into the project. To resume after a reload, Studio keeps the file's handle (a drop gives one through `getAsFileSystemHandle`, the picker gives one directly) and asks for read permission again.
5. **Resume is offered on the start screen,** for now. Revisit once we see how often conversions are interrupted; offering it when the project reopens is the alternative.
