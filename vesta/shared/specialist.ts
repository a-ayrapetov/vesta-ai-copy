// Fixed public product pages and reviewed photographs. No shopper input in a fetch URL.
const base = "https://www.rusclothing.com/";
const entry = (key: string, slug: string, name: string, color: string, path: string) => ({
  key, name, color, url: base + "russian-clothing/traditional/kosovorotka-shirts/" + slug + "/",
  image: base + "images/thumbnails/400/511/detailed/" + path,
});
export const shirts = [
  entry("1000", "old-style-russian-shirt-with-embroidery", "Old Russian kosovorotka shirt with red embroidery", "Gray", "8/impl-shirt-starorus-gre.jpg"),
  entry("1039", "russian-shirt-kosovorotka-en", "Russian kosovorotka shirt with blue trim", "Ivory", "8/rc-vlad.jpg"),
  entry("2918", "russian-shirt-cotton", "Traditional Russian blue cotton shirt", "Blue", "14/russian-blue-shirt.1jpg.jpg"),
];
export const specialistPhoto = (address: string) => shirts.find(s => s.image === address);
