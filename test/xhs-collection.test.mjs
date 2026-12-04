import assert from "node:assert/strict";
import test from "node:test";
import { extractXhsItems, resolveXhsImageUrl } from "../ops/lib/xhs-item.mjs";

const video = {
  itemKey: "video-1", title: "Video", href: "https://www.xiaohongshu.com/explore/video-1",
  imageSrc: "media/v2/video.webp", desc: "", isVideo: true,
  extraInfo: { publish_timestamp: 1796034641, icon_counts: { like: "3.6万", star: "3763", comment: "3527", view: "1131万" }, image_overlays: [{ position: "bottom_right", text: "01:00" }] },
};
const image = { ...video, itemKey: "image-1", title: "Image", href: "https://www.xiaohongshu.com/explore/image-1", isVideo: false, imageSrc: "media/v2/image.webp", extraInfo: { publish_timestamp: 1796034642, icon_counts: {}, image_overlays: [] } };

test("extracts only Xiaohongshu item arrays from escaped RSC chunks", () => {
  const chunk = `${JSON.stringify({ items: [{ unrelated: true }] }).slice(1, -1)} ${JSON.stringify({ items: [video, image] }).slice(1, -1)}`;
  const html = `<script>self.__next_f.push([1,${JSON.stringify(chunk)}])</script>`;
  assert.deepEqual(extractXhsItems(html).map((item) => item.itemKey), ["video-1", "image-1"]);
});

test("resolves only complete HTTPS image candidates", () => {
  assert.equal(resolveXhsImageUrl("media/v2/a.webp", "https://source.example/ent?tab=xhs"), "https://source.example/media/v2/a.webp");
  assert.equal(resolveXhsImageUrl("http://cdn.example/a.webp", "https://source.example/"), undefined);
  assert.equal(resolveXhsImageUrl("javascript:alert(1)", "https://source.example/"), undefined);
  assert.equal(resolveXhsImageUrl("https://u:p@cdn.example/a.webp", "https://source.example/"), undefined);
  assert.equal(resolveXhsImageUrl("https://u@cdn.example/a.webp", "https://source.example/"), undefined);
});
