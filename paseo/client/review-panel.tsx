import {
  type PluginAgentPanelProps,
  type TerminalRef,
  usePaseo,
  useRpc,
  useSubscription,
  useTerminals,
} from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { discardReview, reviewStatus, sendReview, startReview, type ReviewState } from "../shared/review.ts";
import { pendingReview, requestKey, subscribeToReviewRequests, takeReview } from "./review-requests.ts";

type TerminalKey = TerminalRef["key"];
const focusedTerminals = new Set<TerminalKey>();

export function clearFocusedTerminals() {
  focusedTerminals.clear();
}

function statusText(state: ReviewState) {
  switch (state.status) {
    case "idle": return "No review open.";
    case "open": return `Reviewing: ${state.subject}`;
    case "sent": return `Sent ${state.count} ${state.count === 1 ? "note" : "notes"} to the agent.`;
    case "unsent": return `${state.count} unsent ${state.count === 1 ? "note" : "notes"}.`;
    case "failed": return state.message;
  }
}

export function ReviewPanel(props: PluginAgentPanelProps) {
  return <AgentReview key={requestKey(props.host.id, props.params.agentId)} {...props} />;
}

function AgentReview({ workspaceId, params: { agentId }, host, theme, layout }: PluginAgentPanelProps) {
  const { colors } = theme;
  const paseo = usePaseo();
  const [state, setState] = useState<ReviewState>();
  const [focusError, setFocusError] = useState("");
  const subscription = useSubscription(reviewStatus, { agentId }, setState);
  const start = useRpc(startReview);
  const send = useRpc(sendReview);
  const discard = useRpc(discardReview);
  const mutation = useMutation({
    async mutationFn(action: { start: string | undefined } | "send" | "discard") {
      if (typeof action === "object") {
        const path = action.start;
        await start({ agentId, workspaceId, theme: { colors }, ...(path ? { path } : {}) });
      } else if (action === "send") {
        await send({ agentId });
      } else {
        await discard({ agentId });
      }
    },
  });
  const key = requestKey(host.id, agentId);
  const getRequest = useCallback(() => pendingReview(key), [key]);
  const request = useSyncExternalStore(subscribeToReviewRequests, getRequest);
  const { isPending, mutate } = mutation;
  const connected = subscription.status === "live";

  useEffect(() => {
    if (connected && !isPending && request && takeReview(key, request)) {
      mutate({ start: request.path });
    }
  }, [connected, isPending, key, mutate, request]);

  const terminalId = state?.status === "open" ? state.terminalId : undefined;
  const [terminal] = useTerminals({
    hosts: [host.id],
    where: (item) => item.ref.id === terminalId && item.workspace.id === workspaceId,
  });

  const openTerminal = useCallback(() => {
    if (!terminal) return;
    setFocusError("");
    try {
      paseo.terminals.ref(terminal).focus();
    } catch (error) {
      setFocusError(error instanceof Error ? error.message : String(error));
    }
  }, [paseo, terminal]);

  useEffect(() => {
    if (!terminal || focusedTerminals.has(terminal.key)) return;
    focusedTerminals.add(terminal.key);
    openTerminal();
  }, [terminal, openTerminal]);

  function button(title: string, onPress: () => void, disabled = mutation.isPending) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={{
          backgroundColor: colors.surface1,
          borderColor: colors.border,
          borderWidth: 1,
          borderRadius: 6,
          paddingHorizontal: 12,
          paddingVertical: 8,
        }}
      >
        <Text style={{ color: disabled ? colors.foregroundMuted : colors.foreground }}>{title}</Text>
      </Pressable>
    );
  }

  const connectionError = subscription.status === "error" ? subscription.error.message
    : subscription.status === "closed" ? "The review status stream closed." : undefined;
  const mutationError = mutation.error?.message;
  const error = connectionError ?? (state?.status === "failed" && state.message === mutationError ? undefined : mutationError)
    ?? (state?.status === "open" ? focusError : undefined);
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 20, gap: 12 }}>
      <Text accessibilityLiveRegion="polite" style={{ color: state?.status === "failed" ? colors.statusDanger : colors.foreground }}>
        {state ? statusText(state) : "Connecting to Annotate…"}
      </Text>
      {state && "directory" in state && state.directory && (
        <Text selectable style={{ color: colors.foregroundMuted }}>Kept review: {state.directory}</Text>
      )}
      {error && <Text accessibilityLiveRegion="polite" style={{ color: colors.statusDanger }}>{error}</Text>}
      <View style={{ flexDirection: layout.compact ? "column" : "row", alignItems: "flex-start", gap: 8 }}>
        {state?.status === "open" && button("Open reviewer", openTerminal, !terminal)}
        {state?.status === "unsent" && button(`Send ${state.count} ${state.count === 1 ? "note" : "notes"}`, () => mutation.mutate("send"), !connected || mutation.isPending)}
        {state?.status === "unsent" && button("Discard", () => mutation.mutate("discard"), !connected || mutation.isPending)}
        {(state?.status === "idle" || state?.status === "sent" || state?.status === "failed") &&
          button("Annotate latest reply", () => mutate({ start: undefined }), !connected || isPending)}
      </View>
    </ScrollView>
  );
}
