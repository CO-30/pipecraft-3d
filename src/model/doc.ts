/** 1つの現場の編集データ（建物・配管・設備機器）。Undo/Redo と保存の単位 */
import type { Building } from './building';
import type { Network } from './network';
import type { Fixture } from './fixtures';
import type { EstimateSettings } from './estimate';
import type { Underlay } from './underlay';
import type { Elevation } from './elevation';
import type { Note } from './notes';

/** 申請図面の現場設定。designGL: 設計地盤高(mm、1階 FL 基準。GL が床より下なら負)。未入力は図面に「仮」 */
export type SiteSettings = { designGL?: number; /** designGL は図面から読めず標準の高さで仮定した値（手で入れると消える） */ glAssumed?: boolean; municipalityProfileId?: string; /** 申請書類の入力値（様式の項目 id → 文字列） */ application?: Record<string, string>;
  /** 配置図から読んだ敷地の高さの点（図面座標 mm、gl: 設計 GL からの mm） */ groundPoints?: { x: number; y: number; gl: number }[];
  /** 自動で置いたマスを使う人が消した所（ここには自動で置き直さない） */ manholeSuppressed?: { x: number; y: number }[];
  /** 確認の質問に答えたときの、図面からのおすすめ（質問 id → 値）。後で図面が変わったら聞き直す */ confirmBasis?: Record<string, string>;
  /** 敷地境界（いちばん下の階の図面座標 mm の多角形。辺 i は boundary[i] → boundary[i+1]） */ boundary?: { x: number; y: number }[];
  /** 道路に面する辺（境界の辺の番号）と幅員(mm)・道路名。幅員が分からなければ空 */ roads?: SiteRoad[];
  /** 境界をどうやって入れたか（drawing: 図面から読んだまま、hand: 手で描いた・直した） */ boundaryFrom?: 'drawing' | 'hand';
  /** 図面に書かれた敷地面積（㎡。読めたときだけ。手で直した境界と比べる） */ siteAreaRead?: number;
  /** 真北の向き（平面図の上から時計回りの度、0〜359）。入れたときだけ申請の平面図に方位記号を描く */ north?: number;
  /** 給水の取出し（配水管・サドル分水栓・引込）。位置は量水器と道路から自動で決め、ここは管種などの手直しだけ持つ */ waterIntake?: WaterIntakeSettings;
  /** 給水平面図の建物の中（drawing: 取り込んだ図面の線〈既定。無ければ walls〉、walls: 壁と器具の外形、blank: 外壁と器具の名前だけ） */ waterPlanInside?: 'blank' | 'walls' | 'drawing';
  /** 平面図の階の並べ方（column: 2 階を 1 階の下、row: 左右。省略＝自動: 上下に並べ、縮尺が小さくなりすぎるときだけ左右） */ planFloors?: 'column' | 'row' };

/** 給水の取出しの手直し（省略時は自治体の標準。無ければ 配水管 HIVP φ50・引込 HI。mainOffset: 道路境界から配水管まで mm） */
export type WaterIntakeSettings = { main?: { material: string; diameter: number }; service?: { material: 'HI' | 'SUS' | 'PE' }; tapOffset?: number; mainOffset?: number };

/** 道路に面する境界の辺。edge: 境界の辺の番号、width: 幅員(mm)、name: 道路名（町道292号 など）、
 * kind: 建築基準法の道路の種類、widthGuess: 図面の線の間隔から測った幅員の目安(mm。確かめるまで図面には書かない） */
export type SiteRoad = { edge: number; width?: number; name?: string; widthGuess?: number; /** 道路の種類（法42条1項1号 など） */ kind?: string };

/** estimate: 積算設定（単価・余長・税など）。古いテスト等で省略時は既定値として扱う */
export type Doc = { building: Building; network: Network; fixtures: Record<string, Fixture>; estimate?: EstimateSettings; underlays?: Record<string, Underlay>; elevations?: Record<string, Elevation>; site?: SiteSettings; /** 図面・3D のメモ（省略可） */ notes?: Record<string, Note> };
