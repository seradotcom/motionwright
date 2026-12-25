# Free scenes

A free scene is one shot of the film drawn by its own code. The first supported language is a web page, so a scene can use anything a browser can draw: HTML, CSS, SVG, 2D canvas, WebGL and Three.js, alone or mixed. The contract does not depend on that language. Every scene ends as one clip of the film, and another engine is added as a new variant with its own compiler.

There is no list of allowed effects. The boundary is where the code runs, not what it draws.

## What the project keeps

- The source files, the entry file and the project media the page reads by a relative path.
- Parts, which name regions of the picture in plain words, and controls, which expose values worth changing without the code. They help people and tools. They do not restrict what can be edited.
- Manual adjustments, stored apart from the source. They stay attached when newer code arrives, and the review names the ones whose element is gone.
- Earlier versions, which can be compared and restored. Restoring saves a new version, so nothing is lost.

A film, one correction or a group of adjustments is saved as a single change, under the same revision checks and locks as every other edit.

## Where the code runs

**Rendering.** Each scene is recorded inside the Semwright driver sandbox. It has no network and reads only its own folder, the attached media and the sealed runtime. The browser reserves a large address range when it starts, so this one tool declares a heavier workload in its manifest. That raises reserved addresses, processor time and output size. It does not raise the memory it can write, network access or file access.

On Windows a sandboxed tool cannot start its own file. The manifest there names a second tool, `hyperframes-node-child`: a sealed copy of the same Node, which records the scenes. The Windows render check makes a two-scene film with footage and music this way.

**Preview.** The Studio opens the page in an iframe with an opaque origin, served by its own `motionwright-scene` scheme. The content policy of the application admits that single frame source. The page cannot call the application, read its storage or reach the network. `allow-same-origin` must never be added to that frame.

On Linux the preview shares a process with the Studio. Code that never returns can freeze the window. The Studio remembers a scene that stopped answering and does not open it again without asking.

## Making the video

Motionwright records one clip per scene and joins the clips with transitions, voice, music and captions. A film has no fixed length and does not need a voice. Only the scenes that changed are recorded again. A long scene is recorded in segments and continues from the last finished one after an interruption.

**The order of a frame.** The page first moves its animations, then runs every `mw.onFrame` in the order they were written, and then draws the 3D scenes. A drawing that copies a 3D scene or a video runs again once their picture is there, so it never shows the one before. The recorder does not play videos: it places each picture beside its `<video>`, and whatever reads that video gets the picture.

**The preview and the video.** The preview plays footage with the browser's own player, which can be up to one picture away from the exact one while it plays. It is exact when it is stopped, and in the finished video. The preview uses the graphics card and the recorder does not, so the video does not depend on the card of the computer. Fine edges and shadows of a 3D scene can differ slightly between the two, and a heavy 3D scene takes longer to record than to play.

## Working with an agent

An agent proposes code through the local connection. Nothing is saved until a person reviews the moving result and applies it.

**Limits are optional.** A request can say which scenes to work on, and can protect the voice, the duration or locked scenes. The Studio enforces them when it reads the answer: whatever falls outside is left out, and the review says so. Without limits the agent works on the whole request. A limit applies to a scene, not to one element inside its code.

**Seeing the scenes.** An agent can ask for still frames of a scene before proposing it, together with the errors of the page. Frames can show the person's own photos and videos, so the Studio asks the first time for each agent. The permission can be withdrawn in Settings.
