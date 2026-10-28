import { describe, expect, it } from "vitest";
import { VERDICTS } from "./types";

describe("공통 자료형", () => {
  it("판정 종류는 네 가지로 고정된다", () => {
    expect(VERDICTS).toEqual(["보장됨", "조건부", "보장 안 됨", "판단 어려움"]);
  });
});
