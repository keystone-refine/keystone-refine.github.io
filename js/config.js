// Publication metadata and the scenes each section shows. Leave unavailable links empty.
export const project = {
  authors: [
    { name: "Sithu Aung", affiliation: "1", url: "https://sithu31296.github.io/" },
    { name: "Viktor Kocur", affiliation: "2", url: "https://github.com/kocurvik" },
    { name: "Yaqing Ding", affiliation: "3", url: "https://scholar.google.com/citations?hl=zh-CN&user=DkrdHFgAAAAJ" },
    { name: "Torsten Sattler", affiliation: "4", url: "https://tsattler.github.io/" },
    { name: "Zuzana Kukelova", affiliation: "1", url: "https://cmp.felk.cvut.cz/~kukelova/" },
  ],
  affiliations: "¹ VRG, FEE, Czech Technical University in Prague · ² FMPH, Comenius University in Bratislava · ³ Southeast University · ⁴ CIIRC, Czech Technical University in Prague",
  venue: "", // e.g. "CVPR 2027"; shown under the affiliations when set
  paperUrl: "https://arxiv.org/abs/2611.39121",
  pdfUrl: "https://arxiv.org/pdf/2611.39121",
  codeUrl: "https://github.com/sithu31296/keystone", // "Code will be made publicly available."
  abstract: [
    "Feed-forward reconstruction networks, e.g., VGGT, predict camera poses and dense geometry for a set of images in a single forward pass. They are highly efficient, making them an attractive alternative to classical Structure-from-Motion (SfM) approaches based on local feature matches. However, their camera pose estimates are clearly less accurate than those obtained by feature-based SfM. Recent work has therefore proposed increasingly elaborate pipelines that combine feed-forward predictions with classical SfM.",
    "In this paper, we explore a much simpler alternative. We take initial camera poses from any method, such as an off-the-shelf reconstruction network, and iteratively refine them with local feature matches through multiple rounds of triangulation and bundle adjustment. Scenes too large for one forward pass are predicted in two interleaved partitions of overlapping chunks, placed in a common frame by averaging similarity transformations estimated on their shared images, and then refined as a whole.",
    "Despite its simplicity, this approach, which we call Keystone, substantially improves feed-forward, classical, and hybrid initializations alike and brings them to nearly the same accuracy. In particular, the noisy poses of feed-forward networks are good enough: starting from them, Keystone outperforms both classical SfM and (significantly more complex) recent hybrid pipelines on standard benchmarks, including challenging settings involving lens distortion and long video sequences. Given its simplicity and strong results, Keystone represents a solid baseline for future research on feed-forward methods for accurate 3D reconstruction and practical SfM systems. Code will be made publicly available.",
  ],
  bibtex: `@article{aung2026keystone,
  title   = {Keystone: Proper Refinement Matters More Than Accurate SfM Initialization},
  author  = {Aung, Sithu and Kocur, Viktor and Ding, Yaqing and Sattler, Torsten and Kukelova, Zuzana},
  journal = {arXiv preprint arXiv:2611.39121},
  year    = {2026}
}`,
  // Scene ids under assets/scenes/.
  heroScene: "exhibition_hall_dvlt",
  heroRounds: 5, // rounds of that run the teaser plays
  // Other initializations the teaser shows afterwards (camera set ids of the scene: start, result).
  heroOthers: [["solv3r", "solv3r_k"], ["dgsfm", "dgsfm_k"], ["gluemap", "gluemap_k"]],
  roundScenes: ["berlin_high", "london_medium", "alameda_low", "courtyard", "rotunda", "botanical_garden", "exhibition_hall"],
  explorerScenes: ["rotunda", "courtyard", "botanical_garden", "relief_2", "statue", "rushmore", "london"],
  chunkScene: "alameda_chunked",
  // Chunked runs replayed from the separate chunk predictions to the refined cameras.
  chunkedScenes: [
    { label: "Video sequences", scenes: ["slam_house_loop", "slam_desk", "slam_bench", "aachen_seq1", "aachen_seq5"] },
    { label: "Large collections", scenes: ["aachen_db", "lamar_hge", "lamar_lin"] },
  ],
  sceneTitles: {
    slam_lab_room: "Lab room", slam_house_loop: "House loop", slam_desk: "Desk", slam_bench: "Bench", slam_large_loop: "Large loop",
    aachen_seq1: "Aachen-1", aachen_seq5: "Aachen-5", aachen_gopro: "Aachen GoPro", aachen_db: "Aachen", lamar_hge: "LaMAR HGE", lamar_lin: "LaMAR LIN",
    rotunda: "Rotunda", courtyard: "Courtyard", botanical_garden: "Botanical garden", relief_2: "Relief", statue: "Statue",
    rushmore: "Mount Rushmore", alameda_low: "Alameda", london_medium: "London", alameda_high: "Alameda", berlin_high: "Berlin", nyc_high: "New York", old_computer: "Old computer", delivery_area: "Delivery area", observatory: "Observatory", door: "Door", london: "London", exhibition_hall: "Exhibition hall", exhibition_hall_omega: "Exhibition hall (VGGT-Ω)",
  },
};
