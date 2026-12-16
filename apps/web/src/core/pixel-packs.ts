export const avatarIds = ["steppy", "frog", "owl", "rabbit", "cat", "capybara", "axolotl"] as const;
export type AvatarId = (typeof avatarIds)[number];

export const avatarLabels: Record<AvatarId, string> = {
  steppy: "Steppy",
  frog: "Ếch đeo kính",
  owl: "Cú mèo",
  rabbit: "Thỏ hồng",
  cat: "Mèo khăn xanh",
  capybara: "Capybara",
  axolotl: "Kỳ giông hồng",
};

export const stickerPackIds = ["animated", "memes", "study"] as const;
export type StickerPackId = (typeof stickerPackIds)[number];

export const stickerPackLabels: Record<StickerPackId, string> = {
  animated: "Steppy động",
  memes: "Meme",
  study: "Học tập",
};

export const stickerIds = [
  // Animated (12)
  "wave",
  "love",
  "sob",
  "dance",
  "typing",
  "sleepy",
  "panic",
  "peek",
  "cheer",
  "snack",
  "confused",
  "hug",
  // Memes (8)
  "flop",
  "rage-typing",
  "low-battery",
  "blanket",
  "sulk",
  "slipper",
  "deadline",
  "petrified",
  // Study static (18)
  "hello",
  "thumbs-up",
  "celebrate",
  "trophy",
  "star",
  "streak",
  "thinking",
  "puzzled",
  "hint",
  "teach",
  "reading",
  "focus",
  "practice",
  "laptop",
  "backpack",
  "book-peek",
  "tea",
  "nap",
] as const;

export type StickerId = (typeof stickerIds)[number];

export const stickerLabels: Record<StickerId, string> = {
  wave: "Vẫy chào",
  love: "Thả tim",
  sob: "Khóc hu hu",
  dance: "Nhảy ăn mừng",
  typing: "Đang gõ bài",
  sleepy: "Buồn ngủ",
  panic: "Hoảng hốt",
  peek: "Ngó xem",
  cheer: "Cổ vũ",
  snack: "Ăn vặt",
  confused: "Bối rối",
  hug: "Ôm an ủi",
  flop: "Gục ngã",
  "rage-typing": "Gõ tới bến",
  "low-battery": "Cạn pin",
  blanket: "Trùm chăn",
  sulk: "Dỗi rồi",
  slipper: "Cầm dép",
  deadline: "Chạy deadline",
  petrified: "Đứng hình",
  hello: "Chào bạn học",
  "thumbs-up": "Tuyệt vời",
  celebrate: "Chúc mừng",
  trophy: "Đạt mục tiêu",
  star: "Xuất sắc",
  streak: "Giữ chuỗi học",
  thinking: "Đang suy nghĩ",
  puzzled: "Hơi khó hiểu",
  hint: "Gợi ý nhỏ",
  teach: "Giảng bài",
  reading: "Đọc tài liệu",
  focus: "Tập trung cao độ",
  practice: "Luyện tập",
  laptop: "Học với máy tính",
  backpack: "Sẵn sàng học",
  "book-peek": "Ló sau trang sách",
  tea: "Nghỉ uống trà",
  nap: "Chợp mắt chút",
};

export type StickerAsset = {
  id: StickerId;
  label: string;
  pack: StickerPackId;
  still: string;
  animated?: string;
};

const animatedStickerIds = [
  "wave",
  "love",
  "sob",
  "dance",
  "typing",
  "sleepy",
  "panic",
  "peek",
  "cheer",
  "snack",
  "confused",
  "hug",
] as const;

const memeStickerIds = [
  "flop",
  "rage-typing",
  "low-battery",
  "blanket",
  "sulk",
  "slipper",
  "deadline",
  "petrified",
] as const;

const studyStickerIds = [
  "hello",
  "thumbs-up",
  "celebrate",
  "trophy",
  "star",
  "streak",
  "thinking",
  "puzzled",
  "hint",
  "teach",
  "reading",
  "focus",
  "practice",
  "laptop",
  "backpack",
  "book-peek",
  "tea",
  "nap",
] as const;

export const stickersByPack: Record<StickerPackId, readonly StickerId[]> = {
  animated: animatedStickerIds,
  memes: memeStickerIds,
  study: studyStickerIds,
};

function buildStickerAsset(id: StickerId): StickerAsset {
  const still = `/stickers/steppy/static/${id}.webp`;
  if ((animatedStickerIds as readonly string[]).includes(id)) {
    return {
      id,
      label: stickerLabels[id],
      pack: "animated",
      still,
      animated: `/stickers/steppy/${id}.gif`,
    };
  }
  if ((memeStickerIds as readonly string[]).includes(id)) {
    return {
      id,
      label: stickerLabels[id],
      pack: "memes",
      still,
      animated: `/stickers/steppy/memes/${id}.gif`,
    };
  }
  return {
    id,
    label: stickerLabels[id],
    pack: "study",
    still,
  };
}

export const stickerCatalog: Record<StickerId, StickerAsset> = Object.fromEntries(
  stickerIds.map((id) => [id, buildStickerAsset(id)]),
) as Record<StickerId, StickerAsset>;

export function isStickerId(value: string): value is StickerId {
  return Object.prototype.hasOwnProperty.call(stickerCatalog, value);
}

export function getStickerSrc(id: StickerId, preferAnimated = true): string {
  const asset = stickerCatalog[id];
  return preferAnimated && asset.animated ? asset.animated : asset.still;
}
