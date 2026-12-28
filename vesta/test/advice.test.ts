import { expect, test } from "vitest";
import { clothingAdvice } from "../worker/advice";

test.each([
  ["Can you explain how to cuff jeans? Don't show me products.", /fold.*hem/i],
  ["Advice only. How do I cuff jeans with my boots?", /fold.*boot/i],
  ["How can I roll up my denim trousers over sneakers?", /fold.*shoe/i],
  ["What color shirt would go with blue jeans and black boots?", /white.*shirt.*blue.*black/i],
  ["How should I wash my wool coat? No shopping.", /label.*wool.*dry/i],
  ["Cleaning my wool overcoat at home", /label.*wool/i],
  ["How should I care for my suede boots? Advice only.", /dry.*suede brush/i],
  ["My suede ankle boots are wet", /dry.*heat/i],
  ["How do I measure for a belt size?", /buckle.*hole/i],
  ["What length belt do I need for my jeans?", /buckle.*hole/i],
  ["How do I measure my jeans inseam?", /crotch.*hem/i],
  ["Where should I measure the inside leg on trousers?", /crotch.*hem/i],
  ["How should I style my red dress for work?", /red dress.*blazer/i],
  ["Can I wear a crimson dress to the office?", /dress.*blazer/i],
  ["What is the difference between petite and regular sizing?", /petite.*regular.*rise/i],
  ["How do I measure my waist?", /tape.*waist.*level/i],
  ["How should jeans fit me?", /sit.*waistband.*thigh/i],
  ["What goes with boots? Please do not browse the catalog.", /boots?/i],
  ["How should I wash my blue jeans? No product suggestions.", /label.*inside out/i],
  ["Can you guarantee a size from height alone?", /height.*size.*measure/i],
  ["Sizing advice only. No store searches or product suggestions.", /measure.*chart/i],
] as const)("gives practical guidance for %s", (message, expected) => {
  expect(clothingAdvice(message)).toMatch(expected);
});

test("asks for missing context without guessing a body, a size or a product", () => {
  const reply = clothingAdvice("Advice only, please.");
  expect(reply).toMatch(/\?/);
  expect(reply).not.toMatch(/height|waist|shop|search|size chart|store|\$/i);
});

test("uses what was actually said about occasion and footwear", () => {
  expect(clothingAdvice("What should I wear with this dress?")).not.toMatch(/red dress|office/);
  expect(clothingAdvice("How do I cuff my jeans?")).not.toMatch(/boots/);
  expect(clothingAdvice("How do I measure my waist for jeans?")).not.toMatch(/crotch/);
  expect(clothingAdvice("How should a dress fit?")).not.toMatch(/height/);
});
