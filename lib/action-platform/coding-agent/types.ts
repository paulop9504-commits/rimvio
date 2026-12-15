/** Autonomous Studio coding-agent contracts. */

import type { LLMProviderId, ModelSelectionMode } from "@/lib/action-platform/llm/types";

export type AgentMode = "normal" | "rimvio_guide" | "debug" | "review";

export type AgentTaskStatus =
  | "queued"
  | "running"
  | "paused"
  | "waiting_approval"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentLoopStage =
  | "observe"
  | "plan"
  | "act"
  | "execute"
  | "observe_result"
  | "analyze"
  | "repair"
  | "verify"
  | "complete";

export type AgentToolName =
  | "project.inspect"
  | "project.search"
  | "project.search_code"
  | "project.list_files"
  | "project.get_file_tree"
  | "project.get_project_info"
  | "project.read_file"
  | "project.read_context"
  | "project.write_file"
  | "project.apply_patch"
  | "project.create_file"
  | "project.rename_file"
  | "file.create"
  | "file.patch"
  | "file.rename"
  | "file.delete"
  | "code.apply_diff"
  | "code.inspect_diff"
  | "terminal.run"
  | "terminal.get_output"
  | "terminal.get_process_status"
  | "build.run"
  | "test.run"
  | "test.get_results"
  | "lint.run"
  | "typecheck.run"
  | "sandbox.start"
  | "sandbox.stop"
  | "sandbox.inspect"
  | "browser.launch"
  | "browser.open"
  | "browser.inspect"
  | "browser.get_dom"
  | "browser.get_screenshot"
  | "browser.get_console_errors"
  | "browser.get_network_errors"
  | "browser.click"
  | "browser.type"
  | "browser.fill"
  | "browser.submit"
  | "browser.reload"
  | "browser.navigate"
  | "browser.set_viewport"
  | "browser.close"
  | "git.status"
  | "git.diff"
  | "git.log"
  | "git.rollback"
  | "task.update_plan"
  | "task.ask_user"
  | "guideline.check"
  | "action.verify"
  | "release.prepare";

export type AgentEventType =
  | "task_started"
  | "stage"
  | "plan_updated"
  | "tool_started"
  | "tool_finished"
  | "file_read"
  | "file_written"
  | "observation"
  | "error_analyzed"
  | "repair_attempt"
  | "approval_required"
  | "checkpoint"
  | "task_paused"
  | "task_resumed"
  | "task_cancelled"
  | "task_completed"
  | "task_failed"
  | "log";

export type AgentEvent = {
  id: string;
  taskId: string;
  type: AgentEventType;
  at: string;
  stage?: AgentLoopStage;
  message: string;
  data?: Record<string, unknown>;
};

export type PlanStep = {
  id: string;
  title: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  detail?: string;
};

export type ErrorRecord = {
  at: string;
  stage: AgentLoopStage;
  fingerprint: string;
  message: string;
  file?: string;
};

export type RepairAttempt = {
  at: string;
  fingerprint: string;
  strategy: string;
  result: "improved" | "same" | "worse" | "fixed";
  detail: string;
};

export type Checkpoint = {
  id: string;
  at: string;
  label: string;
  files: Record<string, string>;
};

export type ApprovalRequest = {
  id: string;
  kind: "delete_file" | "network" | "deploy" | "destructive" | "terminal";
  message: string;
  status: "pending" | "approved" | "rejected";
  createdAt: string;
};

export type ToolCallRecord = {
  id: string;
  name: AgentToolName;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  ok: boolean;
  at: string;
  durationMs: number;
};

export type AgentTask = {
  id: string;
  projectId: string;
  userRequest: string;
  mode: AgentMode;
  status: AgentTaskStatus;
  stage: AgentLoopStage;
  requirements: string[];
  acceptanceCriteria: string[];
  executionPlan: PlanStep[];
  currentStepId: string | null;
  completedSteps: string[];
  modifiedFiles: string[];
  createdFiles: string[];
  observations: string[];
  errorHistory: ErrorRecord[];
  repairAttempts: RepairAttempt[];
  toolCalls: ToolCallRecord[];
  testResults: Record<string, unknown> | null;
  verificationResults: Record<string, unknown> | null;
  guideline: { passed: boolean; issues: string[] } | null;
  executionId: string | null;
  releaseId: string | null;
  checkpoints: Checkpoint[];
  approvalRequests: ApprovalRequest[];
  iteration: number;
  maxIterations: number;
  maxSameErrorRepairs: number;
  sameErrorStreak: number;
  lastErrorFingerprint: string | null;
  message: string;
  createdAt: string;
  updatedAt: string;
  pausedAt: string | null;
  cancelledAt: string | null;
  /** LLM selection — preserved across mid-task model switches. */
  modelMode: ModelSelectionMode;
  selectedProvider: LLMProviderId | null;
  selectedModel: string | null;
  modelSelectionReason: string | null;
  browserSessionId: string | null;
  llmUsed: boolean;
  terminalLog: string | null;
};

export type ToolResult = {
  ok: boolean;
  output: Record<string, unknown>;
  message: string;
};

export type ToolDefinition = {
  name: AgentToolName;
  description: string;
  shipped: boolean;
  execute: (task: AgentTask, input: Record<string, unknown>) => Promise<ToolResult>;
};
