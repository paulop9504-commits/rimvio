/**
 * Product Agent runs published Hub Actions.
 * Studio Agent edits a supplier project.
 * A product utterance that asks for the other job stops here.
 */

const STUDIO_WORK =
  /스튜디오에서|studio\s*agent|코딩해|코드\s*(?:작성|수정|고쳐)|handler\.ts|터미널|git\s+(?:status|diff|log|commit|push)|npm\s|npx\s|python\s+\S|node\s+\S+\.(?:js|mjs|cjs|ts)|`[^`]+`에서 `[^`]+`를 `[^`]+`로|실행 `[^`]+`/i;

export function productUtteranceAsksForStudio(utterance: string): boolean {
  return STUDIO_WORK.test(utterance.trim());
}

export const STUDIO_BOUNDARY_MESSAGE =
  "코드 수정과 터미널 실행은 Studio에서 합니다. 이 화면은 Hub에 등록된 Action을 실행합니다.";
