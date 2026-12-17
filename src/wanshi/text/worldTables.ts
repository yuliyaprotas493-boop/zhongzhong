// MIND-08 24 世界同义/反义表（数据层，逐文件豁免登记见 core/mind-stock-registry.json）。
// 数据来自实验室 worldTablesFull（全表评审零 warn 零 reject）；引擎只认注入
// （core/mind/wordTables.ts），默认空表零题材词。同义只收真等价/缩略，
// 反义只收题材对立对。由 text/genres.ts 单点合并进世界定义。
import type { WorldWordTables } from '../core/mind/types';

export const WORLD_WORD_TABLES: Readonly<Record<string, WorldWordTables>> = {
  "xianxia": {
    synonymGroups: [["秘籍","功法","心法"],["师父","师尊"],["丹药","丹丸"],["宗门","门派"],["令牌","腰牌"],["洞府","石窟"]],
    antonymPairs: [["正道","魔道"],["飞升","陨落"]],
  },
  "east-rule-horror": {
    synonymGroups: [["规则","守则"],["纸条","字条"],["走廊","过道"],["值班室","岗亭"]],
    antonymPairs: [["遵守","违反"]],
  },
  "modern-romance": {
    synonymGroups: [["老板","总裁"],["公寓","住所"],["晚宴","酒会"],["合同","协议"]],
    antonymPairs: [["订婚","退婚"]],
  },
  "historical-romance": {
    synonymGroups: [["王爷","亲王"],["丫鬟","侍女"],["嫁妆","陪嫁"],["媒人","红娘"]],
    antonymPairs: [["嫡出","庶出"]],
  },
  "youth-romance": {
    synonymGroups: [["同桌","邻座"],["操场","球场"],["情书","信笺"],["毕业","结业"]],
    antonymPairs: [["暗恋","明恋"]],
  },
  "apocalypse-survival": {
    synonymGroups: [["避难所","庇护所"],["口粮","干粮"],["丧尸","活尸"],["据点","营地"]],
    antonymPairs: [["感染","免疫"]],
  },
  "criminal-investigation": {
    synonymGroups: [["嫌疑人","嫌犯"],["证物","物证"],["笔录","口供"],["现场","事发地"]],
    antonymPairs: [["有罪","无罪"]],
  },
  "east-city-abilities": {
    synonymGroups: [["异能","超能"],["觉醒","开窍"],["结界","屏障"],["巡夜人","守夜人"]],
    antonymPairs: [["觉醒者","普通人"]],
  },
  "east-haunted-tales": {
    synonymGroups: [["老宅","祖宅"],["祠堂","宗祠"],["纸人","纸扎"],["更夫","打更人"]],
    antonymPairs: [["阳间","阴间"]],
  },
  "post-apocalyptic-rebuilding": {
    synonymGroups: [["营地","聚居点"],["净水","清水"],["废墟","残垣"],["商队","驼队"]],
    antonymPairs: [["重建","毁灭"]],
  },
  "history-court-politics": {
    synonymGroups: [["奏折","奏章"],["丞相","宰相"],["边关","边塞"],["诏书","圣旨"]],
    antonymPairs: [["主战","主和"]],
  },
  "entertainment": {
    synonymGroups: [["经纪人","代理人"],["片场","剧组"],["通告","行程"],["粉丝","影迷"]],
    antonymPairs: [["走红","过气"]],
  },
  "marriage": {
    synonymGroups: [["婚房","新房"],["婆婆","婆母"],["彩礼","聘礼"],["离婚","和离"]],
    antonymPairs: [["结婚","离婚"]],
  },
  "business": {
    synonymGroups: [["股东","合伙人"],["报表","账目"],["竞标","投标"],["收购","并购"]],
    antonymPairs: [["盈利","亏损"]],
  },
  "history-court-drama": {
    synonymGroups: [["贵妃","妃子"],["太监","内侍"],["冷宫","幽宫"],["选秀","选妃"]],
    antonymPairs: [["得宠","失宠"]],
  },
  "wuxia": {
    synonymGroups: [["镖局","镖行"],["掌门","门主"],["兵器","家伙"],["银两","纹银"],["师门","门墙"]],
    antonymPairs: [["正派","邪派"]],
  },
  "campus": {
    synonymGroups: [["教室","课堂"],["宿舍","寝室"],["社团","协会"],["期末","期末考"]],
    antonymPairs: [["及格","挂科"]],
  },
  "espionage": {
    synonymGroups: [["卧底","内应"],["暗号","暗语"],["情报","线报"],["上线","接头人"]],
    antonymPairs: [["暴露","潜伏"]],
  },
  "social-mystery": {
    synonymGroups: [["失踪","失联"],["线索","头绪"],["邻居","街坊"],["监控","录像"]],
    antonymPairs: [["真相","谎言"]],
  },
  "psychological-mystery": {
    synonymGroups: [["幻觉","错觉"],["梦境","梦乡"],["记忆","回忆"],["催眠","入眠"]],
    antonymPairs: [["清醒","恍惚"]],
  },
  "forensics": {
    synonymGroups: [["尸检","验尸"],["死者","逝者"],["毒物","毒剂"],["伤痕","创口"]],
    antonymPairs: [["生前","死后"]],
  },
  "online-game": {
    synonymGroups: [["副本","秘境本"],["装备","行头"],["公会","帮会"],["任务","委托"]],
    antonymPairs: [["上线","下线"]],
  },
  "esports": {
    synonymGroups: [["战队","队伍"],["选手","队员"],["决赛","总决赛"],["教练","领队"]],
    antonymPairs: [["夺冠","出局"]],
  },
  "treasure-expedition": {
    synonymGroups: [["藏宝图","宝图"],["墓室","地宫"],["机关","陷阱"],["罗盘","指南针"]],
    antonymPairs: [["满载而归","空手而回"]],
  },
};
