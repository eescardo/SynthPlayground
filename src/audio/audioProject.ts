import { hasSolo, isPlaybackMuted } from "@/lib/trackVolume";
import { AudioProject } from "@/types/audio";
import { Project } from "@/types/music";

export const toAudioProject = ({ global, tracks, patches, masterFx }: Project): AudioProject => {
  const soloActive = hasSolo(tracks);
  return {
    global,
    tracks: soloActive
      ? tracks.map((track) => {
          const mute = isPlaybackMuted(track, soloActive);
          return mute === Boolean(track.mute) ? track : { ...track, mute };
        })
      : tracks,
    patches,
    masterFx
  };
};
