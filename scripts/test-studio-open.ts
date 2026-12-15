import assert from "node:assert/strict";
import { rememberStudioProject, studioOpenGroups, type StudioOpenProject } from "../lib/action-platform/studio-open";

const projects: StudioOpenProject[] = [
  { id: "prj_sales", name: "매출 분석", updatedAt: "2026-12-16T00:00:00.000Z", publishedVersion: null },
  { id: "prj_market", name: "외식업 시장", updatedAt: "2026-12-15T00:00:00.000Z", publishedVersion: "0.1.0" },
  { id: "prj_old", name: "지난 작업", updatedAt: "2026-12-01T00:00:00.000Z", publishedVersion: null },
];

const recent = rememberStudioProject(rememberStudioProject([], "prj_old"), "prj_sales");
assert.deepEqual(recent, ["prj_sales", "prj_old"]);

const groups = studioOpenGroups(projects, recent, "");
assert.deepEqual(groups.recent.map((project) => project.id), ["prj_sales", "prj_old"]);
assert.deepEqual(groups.local.map((project) => project.id), ["prj_market"]);

const found = studioOpenGroups(projects, recent, "시장");
assert.deepEqual(found.recent.map((project) => project.name), []);
assert.deepEqual(found.local.map((project) => project.name), ["외식업 시장"]);

const gone = studioOpenGroups(projects, ["prj_missing", "prj_sales"], "");
assert.deepEqual(gone.recent.map((project) => project.id), ["prj_sales"]);

console.log("studio open ok");
