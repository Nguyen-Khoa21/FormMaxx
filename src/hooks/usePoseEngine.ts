import { useEffect, useState } from "react";
import { MediaPipePoseEngine } from "../pose/mediapipeEngine";
import type { PoseEngine } from "../pose/PoseEngine";
import type { ModelVariant } from "../pose/types";

export type EngineState =
  | { status: "loading"; engine: null }
  | { status: "ready"; engine: PoseEngine }
  | { status: "error"; engine: null; error: string };

export function usePoseEngine(variant: ModelVariant): EngineState {
  const [state, setState] = useState<EngineState>({ status: "loading", engine: null });

  useEffect(() => {
    let cancelled = false;
    const engine = new MediaPipePoseEngine({ variant });
    setState({ status: "loading", engine: null });
    engine
      .init()
      .then(() => {
        if (cancelled) engine.dispose();
        else setState({ status: "ready", engine });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setState({ status: "error", engine: null, error: err instanceof Error ? err.message : String(err) });
        }
      });
    return () => {
      cancelled = true;
      engine.dispose();
    };
  }, [variant]);

  return state;
}
