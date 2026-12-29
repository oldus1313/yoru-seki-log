"""YAMNetのモデルを、ウェブページが読めるJSONに変換する: python3 tools-pack.py yamnet.tflite yamnet.json

末尾に付いているラベル名のzipは使わないので切り落とし、ラベルは番号で参照する。
モデルの説明情報がそのzipを「ラベル一覧」として指しているので、種別の1バイトを「説明書き」に変える。
計算の中身（重みと手順）には触らない。"""
import base64, json, struct, sys, zipfile

NAME, AXIS_LABELS, DESCRIPTIONS = b'yamnet_label_list.txt', 2, 1
raw = open(sys.argv[1], 'rb').read()
with zipfile.ZipFile(sys.argv[1]) as z:
    labels = z.read(NAME.decode()).decode().splitlines()
    cut = min(i.header_offset for i in z.infolist())
model = bytearray(raw[:cut])
u16 = lambda p: struct.unpack_from('<H', model, p)[0]
i32 = lambda p: struct.unpack_from('<i', model, p)[0]

# FlatBuffersの中で、名前がNAMEの AssociatedFile {name, description, type, ...} を探して type を書き換える
changed, s = 0, model.find(struct.pack('<I', len(NAME)) + NAME)
while s >= 0:
    for p in range(max(0, s - 4096), s):
        if i32(p) != s - p:
            continue
        for t in range(max(0, p - 40), p):
            v = t - i32(t)
            if 0 <= v < cut - 10 and 10 <= u16(v) <= 40 and u16(v + 4) == p - t and u16(v + 8) and model[t + u16(v + 8)] == AXIS_LABELS:
                model[t + u16(v + 8)] = DESCRIPTIONS
                changed += 1
    s = model.find(struct.pack('<I', len(NAME)) + NAME, s + 1)
if changed != 1:
    sys.exit(f'想定と違うモデルです（ラベルの参照が{changed}か所）')

use = {'cough': 'Cough', 'sneeze': 'Sneeze', 'throat': 'Throat clearing', 'snore': 'Snoring', 'speech': 'Speech'}
json.dump({'labels': {k: labels.index(v) for k, v in use.items()}, 'tflite': base64.b64encode(model).decode()}, open(sys.argv[2], 'w'))
