// Verified real post-quantum transactions read from BSC testnet (chain 97).
// Public RPC nodes may prune older logs; this snapshot preserves the recorded history.
import type { OrbitKind, OrbitSnapshot } from "./orbit.ts";
type Meta = [OrbitKind, string, string, string, string, boolean];
const metas: Meta[] = [["agent-account","Agent account","Agent account transfer signed with ML-DSA-65","PQ agent account","0x1bad7a63",false],["mua-vault","Mua vault","Shared vault payment prepared with an ML-DSA-65 signature","Mua private vault (first)","0xf6db8215",false],["mua-vault","Mua vault","Shared vault payment approved by ML-DSA-65 signatures","Mua private vault (first)","0x7047716d",false],["token-launch","Token launch","Tax token created with an ML-DSA-65 creator signature","PQ bonding curve launchpad","0x7112aea3",false],["launchpad","Sealed bid","Launchpad sealed bid signed with ML-DSA-65","PQ sealed-bid launchpad","0xe735b54e",false],["mua-vault","Mua vault","Shared vault spending limit proposed with an ML-DSA-65 signature","Mua shared vault v5","0x6091ec0d",false],["mua-vault","Mua vault","Shared vault spending limit approved by ML-DSA-65 signatures","Mua shared vault v5","0xaa52a410",false],["mua-vault","Mua vault","Shared vault payment prepared with an ML-DSA-65 signature","Mua shared vault v5","0xf6db8215",false],["mua-vault","Mua vault","Shared vault payment approved by ML-DSA-65 signatures","Mua shared vault v5","0x7047716d",false],["mua-vault","Mua vault","Shared vault private offer signed with ML-DSA-65","Mua shared vault v5","0x57668b37",false],["mua-vault","Mua vault","Shared vault offers settled by ML-DSA-65 signatures","Mua shared vault v5","0xf8507f67",false],["mua-vault","Mua vault","Shared vault spending limit proposed with an ML-DSA-65 signature","Mua shared vault v6","0x6091ec0d",false],["mua-vault","Mua vault","Shared vault spending limit approved by ML-DSA-65 signatures","Mua shared vault v6","0xaa52a410",false],["mua-vault","Mua vault","Shared vault payment prepared with an ML-DSA-65 signature","Mua shared vault v6","0xf6db8215",false],["mua-vault","Mua vault","Shared vault payment approved by ML-DSA-65 signatures","Mua shared vault v6","0xf8a751a9",false],["mua-vault","Mua vault","Shared vault voting weights proposed with an ML-DSA-65 signature","Mua shared vault v6","0x083c45d3",false],["mua-vault","Mua vault","Shared vault voting weights approved by ML-DSA-65 signatures","Mua shared vault v6","0xaf222868",false],["mua-vault","Mua vault","Shared vault voting weights cleared by ML-DSA-65 signatures","Mua shared vault v6","0x326ac897",false],["mua-vault","Mua vault","Shared vault private offer signed with ML-DSA-65","Mua shared vault v6","0x57668b37",false],["mua-vault","Mua vault","Shared vault offers settled by ML-DSA-65 signatures","Mua shared vault v6","0x61cf4ddf",false],["token-launch","Token launch","Token created with an ML-DSA-65 creator signature","PQ bonding curve launchpad","0xfa04ba8a",false],["fastlane-vault","Fast Lane vault","Vault payment approved by an ML-DSA-65 signature","PQFastLaneVault","0x4f712166",false],["fastlane-vault","Fast Lane duress","Duress signature froze the vault and paid the decoy","PQFastLaneVault","0x4f712166",true],["fastlane-swap","Fast Lane swap","Swap approved by an ML-DSA-65 signature","PQ Fast Lane swap demo vault","0x4f712166",false],["flap-buy","Flap buy","Flap token buy approved by an ML-DSA-65 signature","PQ Fast Lane Flap vault","0x4f712166",false],["receipt-anchor","Receipt anchor","Post-quantum signed receipt anchored on chain","PQReceiptAnchor","0x1e51314d",false]];
const contracts = ["d41811372962e9579a4097751ce9fbf6c91f340d","b4186fd117f63780e8af7a04815519f1841301a5","1d5412682256f332c3ed843693b1bb1edab113f7","88e792a8da3f2b795bc6e33b131adc06a44363bb","4729afe57f8d9ac12bb2dc76881f4adfbe2dfaa3","e3a23153aa3bcfbc8b0f0cd887e5a9819a1fa00c","0cf009c3d18a58bc0260ed596d73c02aa78bce96","1f45fd21f92880db0de7f5664ddb97eb9c8f407f","4273be6a3a7d81355fd68588e8d2c6d17393fdb3","8873113f77aa1630cabef55ceab492f693ef90c2"];
const senders = ["6641584693250dc176756ee0c824f44c976ca2bd","df1b6ab631cb49c41fd5f8095fe807ecdbdddb27","72bbd9a2d6bc11c7d7853b56d098ea9affe744ae","8516c9039efe537331c7e53a51b865bb70758a94","558a6dedb5e8aa2561b4e14199af9cc6b3b23eeb","4b45aa59959888dddd02e91acf336b3a946819cc"];
const rows: [string, number, number, number, number, number][] = [
  ["35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306",150412712,1798146509,0,0,0],
  ["03d8a09c9827393c0dc25dbad97f6de221bb9e2272a3ddfb6ba8d0ac936f85e1",150830323,1798334772,1,1,0],
  ["741f06ae12f6248d0e9b3be6f6aac6483e6bd51d924c6e0d920c5c9b5f7e5a08",150830387,1798334801,2,1,0],
  ["0b8c56df3689b7615ee7f22ec6d8425573180781dc12e9e684cc091702c7a46d",150875881,1798355312,3,2,0],
  ["450380c208408b5f018919bcf397b03166f42cba4c982b22d5e4103e81346e7f",150877842,1798356197,3,2,1],
  ["772990656f9bd449a3e3024ffac13159bf2b9f7b298cd094a447737044792ae7",150880612,1798357444,4,3,2],
  ["cc60e17edd3a1fd67f76546d7cd674dba7b843d2c672a05ab0f309430f341f46",150907395,1798369519,4,3,3],
  ["87040f40f1803fda76c1fc0b004fba20ce03b9cbf96e150b584b2f7202678a03",151319594,1798555394,5,4,0],
  ["1c7e5e21e9837751fc592276da11f05707c73d00bb8f0f11b4ceee951358524b",151319606,1798555400,6,4,0],
  ["7c3cc4d9923b4adc052aa616b8a2c0d91ff13a6ddeceae5cf2556f843b028bd7",151319635,1798555413,7,4,0],
  ["413e7e8bfb74b47b79f11dc6e573bb99363b1a63e8081224a4337d8960446c65",151319649,1798555419,8,4,0],
  ["c5fd6910fa7ca9cf8fd77b1e9094cfb50ef374a70f78ba73972d563954bffc06",151319700,1798555442,7,4,0],
  ["339adcdfa41f0ee01c8d6a2aa659ebf705c72efce2d7c93ed6bf5f5a07cf6ea2",151319712,1798555448,8,4,0],
  ["f0da4516847a79dde9fcdf4bf9ccae2f6fbd30c20786cc4e6cd3c4e96ca3af56",151319750,1798555465,8,4,0],
  ["01452a3b9b98611574e0a851183caa6b5ed1b1cef4aa270c6d7850f8ca9a70c2",151319796,1798555485,7,4,0],
  ["89efa40908d36ea4720b72b94d5971fb6f6d3b8a2f78072dbd81e5c29d5f918b",151319818,1798555495,9,4,0],
  ["c1efa39e52605b34c379e8712dca99094a301a4e28cfe56d5083f443e4792347",151319839,1798555505,9,4,0],
  ["06a5f4e8968416df2030b94c27c02c35d80cba1a14682594eb19407919ee4263",151319859,1798555514,9,4,0],
  ["50e0fb5a5e6d210f1d9e781aeb632ca3565fbf71f8adcd59ecde6fd3b02c1399",151319880,1798555523,10,4,0],
  ["6fa02f5a276e7ac53bc78b320e415520571b64ff8524388fe12a85cd5f627a5d",151357195,1798572349,11,5,0],
  ["718ce64a1c3253f7d12807c8f8ca0569b9f794f34deefe854b306b64f3e0bd3c",151357207,1798572354,12,5,0],
  ["3ad31d445d4407e2d7ce9a7dc53afd783e184d97b924c0edc2b81f7d6bc9c325",151357238,1798572368,13,5,0],
  ["be2c677a4f6cc6b9a5c7b48d9962473e433249c7e78c7266428480aa65030ebc",151357290,1798572392,13,5,0],
  ["604f9192d4ea6f65af5b522557e02484102d164afb50325da51c819c724e51f0",151357349,1798572418,14,5,0],
  ["bafc277af434e2eae57d612700bce13c87a175275ddcd4cf8f7bbb5cf5cc0186",151357406,1798572444,13,5,0],
  ["2ec9a6a8359a6c0a04a151061649a476fabb6c516cd27b9a0911c42a43117987",151357437,1798572458,14,5,0],
  ["71d5fa4dca66d3a17e3a6287c1554a43a1cdd8223fc641bd8079b10e5b162ef5",151357489,1798572481,13,5,0],
  ["104ebdca570e2b2bf26fd1d13d88c87cf12413e1cbf9cbeb96a12be054c54628",151357521,1798572496,14,5,0],
  ["f2b72c9c3273462549802c9ec4a476363e80505e8231e3b34726f70b55007e4b",151357590,1798572527,14,5,0],
  ["af34e0755e90f01730242f769bd70192e975ea7a52bb5bd6b9ff12febc649007",151357657,1798572557,15,5,0],
  ["e382db80ac8dd9c1010388f5ae94a9f3ade0751844c08606a11d30a6dbc865be",151357668,1798572562,16,5,0],
  ["e3432e743ce8671f7119bbf932624a4cabf73419011234379554a848ecd7f641",151357690,1798572572,13,5,0],
  ["e3ad856c5fbe9c7935070f485e0da9b06c978ce6108700fad04377bcd0f8d130",151357719,1798572585,14,5,0],
  ["0c56d13c9cc32f31430376397d43e8adb5a1c327b04ccb73740e03983da4c542",151357787,1798572616,14,5,0],
  ["2851b78d406beb5326666468d9f3a8783911bbdf2a6a8cbd499755f5bbf50e44",151357827,1798572634,17,5,0],
  ["6ae0c59e0cc1d74cd7ca60f3a9ad33a0e79f40c8ce4ab2289af12a7eafb08be5",151357849,1798572644,13,5,0],
  ["aff28b440660eb6a999a020970549957b3a9497f253c8b3b80c7f60b5614be82",151357870,1798572653,18,5,0],
  ["b357402f40a4e504f9395eb11948b7c00477f1ee105b3d065ce688e391629810",151357892,1798572664,18,5,0],
  ["eb2f574230f49d61e58c3ac1d9c26812207c22677f1bc5b539eda76df1f92389",151357912,1798572673,18,5,0],
  ["4e435881183f31c81a850e421b0cb4236cd2d5c300fa48a932d485ba60f75ddf",151357953,1798572691,19,5,0],
  ["bef6553f675125b0b3fb8849270286d616e7da7b2304aa1855869cd11b023e1f",151457343,1798617498,20,2,4],
  ["ef05304f38e0cac3fb4ebd93d3361ff24f4a2cbc5ab5be269f9c5a809dc199e4",151728717,1798739860,21,6,5],
  ["5072e6e9aadd54a7ebba5f40afc39c71dd10acca438d1cd609fa26c811a7ca8c",151728764,1798739881,22,6,5],
  ["70efb16043b72cbbd4ac6274852c4843ddc52f426e66f0439871e03557fb1429",151732850,1798741723,23,7,5],
  ["a56dcbd2b252490c5d3e576761711cdeb2082ce7390855fa8292fea33ec1f875",151734627,1798742523,24,8,5],
  ["3a8c462848d7ed404898b2ecfd5688a967e58b57c3071543422cb2432a3fff3d",151734688,1798742551,23,7,5],
  ["8c498eb30dd4e588afb0a7fcaff1273cf54f2a3809e6ac52c4fbd770a5413185",151735224,1798742793,24,8,5],
  ["dca16acf3193b369af4b69e089056be3ff34eb0e376ac176a0a87a01a3b0099a",151736098,1798743187,25,9,5],
  ["1df27acd6cda111d71932014e1f95dabf37ff353c6c2e88e9d26fb251f4c2464",151743946,1798746723,23,7,5],
  ["2d4c2a1e40b76daa80a065259049e7dd9a0b2a0e61f8144033762c4d549c9504",151744188,1798746833,24,8,5],
  ["26b1b45f3d0cd69a039667764aa0435ad997bf92ef4be1d89e2f275f79c9b35f",151746931,1798748069,24,8,5],
];
export const ORBIT_SNAPSHOT: OrbitSnapshot = {
  scannedToBlock: 151847088,
  sources: [{"address":"0xdb628ba4eb7859211d46308b4dbd76e31df14c69","name":"PQ Sealed launcher"}],
  transactions: rows.map(([hash, block, time, m, c, f]) => {
    const [kind, label, action, contractName, selector, duress] = metas[m]!;
    return { hash: "0x" + hash, block, time, kind, label, action, contract: "0x" + contracts[c]!, contractName, from: "0x" + senders[f]!, selector, duress, url: "https://testnet.bscscan.com/tx/0x" + hash };
  }),
};
