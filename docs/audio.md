# Audio evidence and editorial workflow

Motionwright treats the source audio file as authority. A voice take enters the project through the desktop/service boundary, not through an agent-authored mutation.

## Measured import

A voice import is content-addressed first. Motionwright verifies the immutable blob SHA-256 and decodes that exact stored file to obtain:

- decoded audio frame count;
- sample rate;
- channel count;
- exact rational duration derived from decoded frames / sample rate.

The asset and measured VoiceTrack are committed atomically against the expected project generation/revision. Importing another take appends another immutable asset/track and changes the active selection; it does not replace prior bytes or prior takes.

Supported decode formats are determined by the pinned Symphonia dependency configured with its full format/codec feature set. Invalid, undecodable, changing-layout or empty streams fail closed.

## Transcript and cues

Transcript intervals use rational time and stable IDs. A manual edit records manual alignment evidence. Measured alignment may be stored only when its engine/source digest/confidence is supplied by a qualified alignment path. Saved alignment results retain the approved wording, original take, receipt, and either an observed interval or UNKNOWN for each word. Partial results stay available in Audio for review. The editable transcript and its captions change only when the alignment covers every word.

In Desktop, use **Inspect voice alignment** to check the active original take, the exact approved script, and the selected runtime admission. **Measure and save alignment** appears after inspection confirms that combination. If the result is unconfirmed, use **Refresh alignment result** to read the saved project and the original request's receipt. A verified completed receipt for the current revision makes **Save original alignment** available. Confirm that edit to adopt the retained result without measuring again.

The selected owner connection can set `voice_alignment` with `input_root` and `source_commit`. Set `input_root` to the existing directory mounted read-only as `analysis-input` by the Broker. Desktop stages the approved original into that same directory only after the dispatch receipt is durable. Set `source_commit` to the 40-character lowercase commit ID recorded for the approved profile source. The Broker must also return an execution binding for the admitted profile; the connection settings alone do not admit it.

Cues also use stable IDs, rational timestamps and explicit evidence. A transcript segment cannot be removed while a cue references it.

## Mix and metering

Voice/music gains and optional mastering targets are versioned intent. They are not measured output evidence.

Source loudness and true peak fields stay UNKNOWN (null) until a qualified, pinned measurement implementation populates them. Motionwright never substitutes sample peak, metadata or a target value for a true-peak measurement.

## Lazy waveform proxy

Waveform display is derived lazily from the immutable voice source. Motionwright streams the original into a size-bounded private temporary file and checks its SHA-256 using the CAS reader. The decoder receives that same seekable capture, and writes the compact proxy one window at a time. The capture and peak generation use bounded buffers. Each page reads from a verified capture of the saved proxy.

The current proxy contract is versioned as `sample-peak-max-abs-v1`:

- one peak represents 2,048 decoded frames across all channels;
- each peak is the maximum absolute sample in that window, quantized to an unsigned 16-bit value;
- the proxy header binds source SHA-256, sample rate, channel count, total decoded frames and peak count;
- page reads are bounded to at most 2,048 peaks; the Studio currently asks for 192 at a time;
- a cache fingerprint binds the producer's source-verification rule, proxy algorithm version, source digest and frames-per-peak;
- the proxy uses the verified derived-cache layer. An entry from an older producer is regenerated once under the current verification rule.

A sample-peak proxy is a navigation visualization. It is **not** LUFS, inter-sample true peak, mastering compliance or output evidence. Those measurements remain UNKNOWN unless a qualified measurement path supplies them.

The desktop command performs proxy generation through a blocking worker rather than the Tauri/UI thread. Browser demo mode returns no waveform page and never synthesizes source bytes.

## Native SDK authority

The Semwright Native SDK can select an existing measured take and edit transcript segments, cues and mix intent through CAS operations. It cannot mint VoiceTrack measurement evidence or bypass byte-bound import.
