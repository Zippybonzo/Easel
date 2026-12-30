import * as custom from "./icons/custom";
import { type IconComponent, type IconProps, createIcon as icon } from "./icons/glyph";
import * as ph from "./icons/phosphor";

// UI icons: Phosphor glyphs (MIT) plus a few originals in ./icons/custom, rendered so they land
// on the pixel grid at the sizes the UI uses. Names keep the Lucide names the app was written
// against. To add a Phosphor glyph, reference `ph.<Name>_<weight>` here and run
// `pnpm exec tsx scripts/build-icons.ts`.

export type { IconComponent, IconProps };
export type LucideIcon = IconComponent;
export type LucideProps = IconProps;

export const Activity = /* @__PURE__ */ icon("Activity", ph.Pulse_regular, "line");
export const Flag = /* @__PURE__ */ icon("Flag", ph.Flag_regular, "line");
export const Airplay = /* @__PURE__ */ icon("Airplay", ph.Screencast_regular, "line");
export const AlarmClock = /* @__PURE__ */ icon("AlarmClock", ph.Alarm_regular, "line");
export const AlertCircle = /* @__PURE__ */ icon("AlertCircle", ph.WarningCircle_regular, "line");
export const AlertTriangle = /* @__PURE__ */ icon("AlertTriangle", ph.Warning_regular, "line");
export const AlignCenter = /* @__PURE__ */ icon("AlignCenter", ph.TextAlignCenter_regular, "line");
export const AlignLeft = /* @__PURE__ */ icon("AlignLeft", ph.TextAlignLeft_regular, "line");
export const AlignRight = /* @__PURE__ */ icon("AlignRight", ph.TextAlignRight_regular, "line");
export const AppWindow = /* @__PURE__ */ icon("AppWindow", ph.AppWindow_regular, "line");
export const AppleLogo = /* @__PURE__ */ icon("AppleLogo", ph.AppleLogo_fill);
export const ArrowDown = /* @__PURE__ */ icon("ArrowDown", ph.ArrowDown_regular, "line");
export const ArrowDownUp = /* @__PURE__ */ icon("ArrowDownUp", ph.ArrowsDownUp_regular, "line");
export const ArrowDownWideNarrow = /* @__PURE__ */ icon(
  "ArrowDownWideNarrow",
  ph.SortDescending_regular,
  "line",
);
export const ArrowLeft = /* @__PURE__ */ icon("ArrowLeft", ph.ArrowLeft_regular, "line");
export const ArrowLeftRight = /* @__PURE__ */ icon(
  "ArrowLeftRight",
  ph.ArrowsLeftRight_regular,
  "line",
);
export const ArrowLeftToLine = /* @__PURE__ */ icon(
  "ArrowLeftToLine",
  ph.ArrowLineLeft_regular,
  "line",
);
export const ArrowRight = /* @__PURE__ */ icon("ArrowRight", ph.ArrowRight_regular, "line");
export const ArrowRightToLine = /* @__PURE__ */ icon(
  "ArrowRightToLine",
  ph.ArrowLineRight_regular,
  "line",
);
export const ArrowUp = /* @__PURE__ */ icon("ArrowUp", ph.ArrowUp_regular, "line");
export const ArrowUpRight = /* @__PURE__ */ icon("ArrowUpRight", ph.ArrowUpRight_regular, "line");
export const AtSign = /* @__PURE__ */ icon("AtSign", ph.At_regular, "line");
export const AudioLines = /* @__PURE__ */ icon("AudioLines", ph.Waveform_regular, "line");
export const AudioWaveform = /* @__PURE__ */ icon("AudioWaveform", ph.Waveform_regular, "line");
export const BadgeCheck = /* @__PURE__ */ icon("BadgeCheck", ph.SealCheck_regular, "line");
export const BarChart3 = /* @__PURE__ */ icon("BarChart3", ph.ChartBar_regular, "line");
export const BarChartHorizontal = /* @__PURE__ */ icon(
  "BarChartHorizontal",
  ph.ChartBarHorizontal_regular,
  "line",
);
export const Bell = /* @__PURE__ */ icon("Bell", ph.Bell_regular, "line");
export const BookMarked = /* @__PURE__ */ icon("BookMarked", ph.BookBookmark_regular, "line");
export const Bookmark = /* @__PURE__ */ icon("Bookmark", ph.BookmarkSimple_regular, "line");
export const Building2 = /* @__PURE__ */ icon("Building2", ph.Buildings_regular, "line");
export const Calculator = /* @__PURE__ */ icon("Calculator", ph.Calculator_regular, "line");
export const Calendar = /* @__PURE__ */ icon("Calendar", custom.calendar);
export const CalendarClock = /* @__PURE__ */ icon("CalendarClock", ph.CalendarDots_regular, "line");
export const CalendarDays = /* @__PURE__ */ icon("CalendarDays", custom.calendar);
export const CalendarPlus = /* @__PURE__ */ icon("CalendarPlus", ph.CalendarPlus_regular, "line");
export const Check = /* @__PURE__ */ icon("Check", ph.Check_bold, "bold");
export const CheckCheck = /* @__PURE__ */ icon("CheckCheck", ph.Checks_bold, "bold");
export const CheckCircle2 = /* @__PURE__ */ icon("CheckCircle2", ph.CheckCircle_fill);
export const CheckSquare = /* @__PURE__ */ icon("CheckSquare", ph.CheckSquare_regular, "line");
export const ChevronDown = /* @__PURE__ */ icon("ChevronDown", ph.CaretDown_regular, "line");
export const ChevronDownCircle = /* @__PURE__ */ icon(
  "ChevronDownCircle",
  ph.CaretCircleDown_regular,
  "line",
);
export const ChevronLeft = /* @__PURE__ */ icon("ChevronLeft", ph.CaretLeft_regular, "line");
export const ChevronRight = /* @__PURE__ */ icon("ChevronRight", ph.CaretRight_regular, "line");
export const ChevronUp = /* @__PURE__ */ icon("ChevronUp", ph.CaretUp_regular, "line");
export const ChevronsDownUp = /* @__PURE__ */ icon(
  "ChevronsDownUp",
  ph.ArrowsInLineVertical_regular,
  "line",
);
export const ChevronsLeft = /* @__PURE__ */ icon(
  "ChevronsLeft",
  ph.CaretDoubleLeft_regular,
  "line",
);
export const ChevronsRight = /* @__PURE__ */ icon(
  "ChevronsRight",
  ph.CaretDoubleRight_regular,
  "line",
);
export const ChevronsUpDown = /* @__PURE__ */ icon(
  "ChevronsUpDown",
  ph.CaretUpDown_regular,
  "line",
);
export const CircleDashed = /* @__PURE__ */ icon("CircleDashed", ph.CircleDashed_regular, "line");
export const CircleHelp = /* @__PURE__ */ icon("CircleHelp", ph.Question_regular, "line");
export const ClipboardList = /* @__PURE__ */ icon(
  "ClipboardList",
  ph.ClipboardText_regular,
  "line",
);
export const Clock = /* @__PURE__ */ icon("Clock", ph.Clock_regular, "line");
export const Clock3 = /* @__PURE__ */ icon("Clock3", ph.Clock_fill);
export const Code2 = /* @__PURE__ */ icon("Code2", ph.Code_regular, "line");
export const Codepen = /* @__PURE__ */ icon("Codepen", ph.CodepenLogo_regular, "line");
export const Columns2 = /* @__PURE__ */ icon("Columns2", ph.SquareSplitHorizontal_regular, "line");
export const Columns3 = /* @__PURE__ */ icon("Columns3", ph.Columns_regular, "line");
export const Columns4 = /* @__PURE__ */ icon("Columns4", ph.Columns_regular, "line");
export const Combine = /* @__PURE__ */ icon("Combine", ph.Stack_regular, "line");
export const Copy = /* @__PURE__ */ icon("Copy", ph.Copy_regular, "line");
export const CopyPlus = /* @__PURE__ */ icon("CopyPlus", ph.CopySimple_regular, "line");
export const CornerDownRight = /* @__PURE__ */ icon(
  "CornerDownRight",
  ph.ArrowElbowDownRight_regular,
  "line",
);
export const CornerUpRight = /* @__PURE__ */ icon(
  "CornerUpRight",
  ph.ArrowBendUpRight_regular,
  "line",
);
export const Hourglass = /* @__PURE__ */ icon("Hourglass", ph.HourglassMedium_regular, "line");
export const Reply = /* @__PURE__ */ icon("Reply", ph.ArrowBendUpLeft_regular, "line");
export const ReplyAll = /* @__PURE__ */ icon("ReplyAll", ph.ArrowBendDoubleUpLeft_regular, "line");
export const Database = /* @__PURE__ */ icon("Database", ph.Database_regular, "line");
export const Download = /* @__PURE__ */ icon("Download", ph.DownloadSimple_regular, "line");
export const ExternalLink = /* @__PURE__ */ icon("ExternalLink", ph.ArrowSquareOut_regular, "line");
export const Eye = /* @__PURE__ */ icon("Eye", ph.Eye_regular, "line");
export const EyeOff = /* @__PURE__ */ icon("EyeOff", ph.EyeSlash_regular, "line");
export const Figma = /* @__PURE__ */ icon("Figma", ph.FigmaLogo_regular, "line");
export const File = /* @__PURE__ */ icon("File", ph.File_regular, "line");
export const FilePlus = /* @__PURE__ */ icon("FilePlus", ph.FilePlus_regular, "line");
export const FileSpreadsheet = /* @__PURE__ */ icon("FileSpreadsheet", ph.FileXls_regular, "line");
export const FileSymlink = /* @__PURE__ */ icon("FileSymlink", ph.ArrowSquareOut_regular, "line");
export const FileText = /* @__PURE__ */ icon("FileText", ph.FileText_regular, "line");
export const FileUp = /* @__PURE__ */ icon("FileUp", ph.FileArrowUp_regular, "line");
export const Film = /* @__PURE__ */ icon("Film", ph.FilmStrip_regular, "line");
export const Filter = /* @__PURE__ */ icon("Filter", ph.FunnelSimple_regular, "line");
export const Flame = /* @__PURE__ */ icon("Flame", ph.Flame_regular, "line");
export const Fingerprint = /* @__PURE__ */ icon("Fingerprint", ph.Fingerprint_regular, "line");
export const Framer = /* @__PURE__ */ icon("Framer", ph.FramerLogo_regular, "line");
export const Gauge = /* @__PURE__ */ icon("Gauge", ph.Gauge_regular, "line");
export const GanttChart = /* @__PURE__ */ icon("GanttChart", custom.timeline);
export const Github = /* @__PURE__ */ icon("Github", ph.GithubLogo_regular, "line");
export const Globe = /* @__PURE__ */ icon("Globe", ph.Globe_regular, "line");
export const Grid3X3 = /* @__PURE__ */ icon("Grid3X3", ph.GridNine_regular, "line");
export const GripVertical = /* @__PURE__ */ icon("GripVertical", ph.DotsSixVertical_bold, "bold");
export const HardDrive = /* @__PURE__ */ icon("HardDrive", ph.HardDrive_regular, "line");
export const Hash = /* @__PURE__ */ icon("Hash", ph.Hash_regular, "line");
export const Heading1 = /* @__PURE__ */ icon("Heading1", ph.TextHOne_regular, "line");
export const Heading2 = /* @__PURE__ */ icon("Heading2", ph.TextHTwo_regular, "line");
export const Heading3 = /* @__PURE__ */ icon("Heading3", ph.TextHThree_regular, "line");
export const Heading4 = /* @__PURE__ */ icon("Heading4", ph.TextHFour_regular, "line");
export const History = /* @__PURE__ */ icon("History", ph.ClockCounterClockwise_regular, "line");
export const Home = /* @__PURE__ */ icon("Home", ph.House_fill);
export const Image = /* @__PURE__ */ icon("Image", ph.Image_regular, "line");
export const ImageMinus = /* @__PURE__ */ icon("ImageMinus", ph.ImageBroken_regular, "line");
export const ImagePlus = /* @__PURE__ */ icon("ImagePlus", ph.Image_regular, "line");
export const Inbox = /* @__PURE__ */ icon("Inbox", ph.Tray_regular, "line");
export const Info = /* @__PURE__ */ icon("Info", ph.Info_regular, "line");
export const Layers = /* @__PURE__ */ icon("Layers", ph.Stack_regular, "line");
export const LayoutDashboard = /* @__PURE__ */ icon(
  "LayoutDashboard",
  ph.SquaresFour_regular,
  "line",
);
export const Keyboard = /* @__PURE__ */ icon("Keyboard", ph.Keyboard_regular, "line");
export const LayoutGrid = /* @__PURE__ */ icon("LayoutGrid", ph.SquaresFour_regular, "line");
export const LayoutTemplate = /* @__PURE__ */ icon("LayoutTemplate", ph.Layout_regular, "line");
export const LineChart = /* @__PURE__ */ icon("LineChart", ph.ChartLine_regular, "line");
export const Link = /* @__PURE__ */ icon("Link", ph.Link_regular, "line");
export const Link2 = /* @__PURE__ */ icon("Link2", ph.LinkSimpleHorizontal_regular, "line");
export const List = /* @__PURE__ */ icon("List", ph.ListBullets_regular, "line");
export const ListChecks = /* @__PURE__ */ icon("ListChecks", ph.ListChecks_regular, "line");
export const ListCollapse = /* @__PURE__ */ icon("ListCollapse", custom.toggleList);
export const ListFilter = /* @__PURE__ */ icon("ListFilter", ph.FunnelSimple_regular, "line");
export const ListOrdered = /* @__PURE__ */ icon("ListOrdered", ph.ListNumbers_regular, "line");
export const ListTree = /* @__PURE__ */ icon("ListTree", ph.TreeView_regular, "line");
export const LinuxLogo = /* @__PURE__ */ icon("LinuxLogo", ph.LinuxLogo_fill);
export const Loader2 = /* @__PURE__ */ icon("Loader2", ph.CircleNotch_bold, "bold", {
  exact: true,
});
export const Lock = /* @__PURE__ */ icon("Lock", ph.LockSimple_regular, "line");
export const LogOut = /* @__PURE__ */ icon("LogOut", ph.SignOut_regular, "line");
export const Mail = /* @__PURE__ */ icon("Mail", ph.EnvelopeSimple_regular, "line");
export const MailOpen = /* @__PURE__ */ icon("MailOpen", ph.EnvelopeOpen_regular, "line");
const MapIcon = /* @__PURE__ */ icon("Map", ph.MapTrifold_regular, "line");
export { MapIcon as Map };
export const MapPin = /* @__PURE__ */ icon("MapPin", ph.MapPin_regular, "line");
export const Maximize = /* @__PURE__ */ icon("Maximize", ph.CornersOut_regular, "line");
export const Maximize2 = /* @__PURE__ */ icon("Maximize2", ph.ArrowsOutSimple_regular, "line");
export const Menu = /* @__PURE__ */ icon("Menu", ph.List_regular, "line");
export const MessageSquare = /* @__PURE__ */ icon("MessageSquare", ph.Chat_regular, "line");
export const MessageSquarePlus = /* @__PURE__ */ icon(
  "MessageSquarePlus",
  ph.ChatText_regular,
  "line",
);
export const MessageSquareText = /* @__PURE__ */ icon(
  "MessageSquareText",
  ph.ChatText_regular,
  "line",
);
export const Minus = /* @__PURE__ */ icon("Minus", ph.Minus_regular, "line");
export const Moon = /* @__PURE__ */ icon("Moon", ph.Moon_regular, "line");
export const MoreHorizontal = /* @__PURE__ */ icon("MoreHorizontal", custom.dotsThree);
export const MousePointerClick = /* @__PURE__ */ icon(
  "MousePointerClick",
  ph.CursorClick_regular,
  "line",
);
export const Move = /* @__PURE__ */ icon("Move", ph.ArrowsOutCardinal_regular, "line");
export const Music = /* @__PURE__ */ icon("Music", ph.MusicNote_regular, "line");
export const Music2 = /* @__PURE__ */ icon("Music2", ph.MusicNotes_regular, "line");
export const Network = /* @__PURE__ */ icon("Network", ph.TreeStructure_regular, "line");
export const Newspaper = /* @__PURE__ */ icon("Newspaper", ph.Newspaper_regular, "line");
export const Palette = /* @__PURE__ */ icon("Palette", ph.Palette_regular, "line");
export const PanelLeft = /* @__PURE__ */ icon("PanelLeft", ph.SidebarSimple_regular, "line");
export const PanelRight = /* @__PURE__ */ icon("PanelRight", ph.SidebarSimple_regular, "line", {
  mirror: true,
});
export const PanelTop = /* @__PURE__ */ icon("PanelTop", ph.Browser_regular, "line");
export const Paperclip = /* @__PURE__ */ icon("Paperclip", ph.Paperclip_regular, "line");
export const PenLine = /* @__PURE__ */ icon("PenLine", ph.PencilLine_regular, "line");
export const PenTool = /* @__PURE__ */ icon("PenTool", ph.PenNib_regular, "line");
export const Pencil = /* @__PURE__ */ icon("Pencil", ph.PencilSimple_regular, "line");
export const Phone = /* @__PURE__ */ icon("Phone", ph.Phone_regular, "line");
export const PieChart = /* @__PURE__ */ icon("PieChart", ph.ChartPie_regular, "line");
export const Pin = /* @__PURE__ */ icon("Pin", ph.PushPin_regular, "line");
export const PinOff = /* @__PURE__ */ icon("PinOff", ph.PushPinSlash_regular, "line");
export const PlayCircle = /* @__PURE__ */ icon("PlayCircle", ph.PlayCircle_regular, "line");
export const Plus = /* @__PURE__ */ icon("Plus", ph.Plus_regular, "line");
export const Presentation = /* @__PURE__ */ icon("Presentation", ph.Presentation_regular, "line");
export const Quote = /* @__PURE__ */ icon("Quote", ph.Quotes_regular, "line");
export const Radical = /* @__PURE__ */ icon("Radical", ph.Radical_regular, "line");
export const RefreshCw = /* @__PURE__ */ icon("RefreshCw", ph.ArrowsClockwise_regular, "line");
export const Repeat2 = /* @__PURE__ */ icon("Repeat2", ph.Repeat_regular, "line");
export const RotateCcw = /* @__PURE__ */ icon(
  "RotateCcw",
  ph.ArrowCounterClockwise_regular,
  "line",
);
export const Scissors = /* @__PURE__ */ icon("Scissors", ph.Scissors_regular, "line");
export const ScrollText = /* @__PURE__ */ icon("ScrollText", ph.Scroll_regular, "line");
export const Search = /* @__PURE__ */ icon("Search", ph.MagnifyingGlass_regular, "line");
export const SeparatorHorizontal = /* @__PURE__ */ icon(
  "SeparatorHorizontal",
  ph.ArrowsInLineVertical_regular,
  "line",
);
export const Settings = /* @__PURE__ */ icon("Settings", ph.Gear_regular, "line");
export const Settings2 = /* @__PURE__ */ icon("Settings2", ph.SlidersHorizontal_regular, "line");
export const Shapes = /* @__PURE__ */ icon("Shapes", ph.Shapes_regular, "line");
export const Share2 = /* @__PURE__ */ icon("Share2", ph.ShareNetwork_regular, "line");
export const Sheet = /* @__PURE__ */ icon("Sheet", ph.GridNine_regular, "line");
export const ShieldAlert = /* @__PURE__ */ icon("ShieldAlert", ph.ShieldWarning_regular, "line");
export const ShieldCheck = /* @__PURE__ */ icon("ShieldCheck", ph.ShieldCheck_regular, "line");
export const Shuffle = /* @__PURE__ */ icon("Shuffle", ph.Shuffle_regular, "line");
export const Sigma = /* @__PURE__ */ icon("Sigma", ph.Sigma_regular, "line");
export const SlidersHorizontal = /* @__PURE__ */ icon(
  "SlidersHorizontal",
  ph.SlidersHorizontal_regular,
  "line",
);
export const Medal = /* @__PURE__ */ icon("Medal", ph.Medal_regular, "line");
export const Knight = /* @__PURE__ */ icon("Knight", custom.knight);
export const Smile = /* @__PURE__ */ icon("Smile", ph.Smiley_regular, "line");
export const Sticker = /* @__PURE__ */ icon("Sticker", custom.sticker);
export const SmilePlus = /* @__PURE__ */ icon("SmilePlus", ph.Smiley_regular, "line");
export const SplitSquareVertical = /* @__PURE__ */ icon(
  "SplitSquareVertical",
  ph.SquareSplitVertical_regular,
  "line",
);
export const Square = /* @__PURE__ */ icon("Square", ph.Square_regular, "line");
export const SquareCheck = /* @__PURE__ */ icon("SquareCheck", ph.CheckSquare_regular, "line");
export const SquareKanban = /* @__PURE__ */ icon("SquareKanban", ph.Kanban_regular, "line");
export const SquareMousePointer = /* @__PURE__ */ icon(
  "SquareMousePointer",
  ph.SelectionAll_regular,
  "line",
);
export const SquarePen = /* @__PURE__ */ icon("SquarePen", ph.NotePencil_regular, "line");
export const SquareSlash = /* @__PURE__ */ icon("SquareSlash", ph.Swap_regular, "line");
export const SquareTerminal = /* @__PURE__ */ icon(
  "SquareTerminal",
  ph.TerminalWindow_regular,
  "line",
);
export const Star = /* @__PURE__ */ icon("Star", custom.star);
export const StarOff = /* @__PURE__ */ icon("StarOff", custom.starOff);
export const Sun = /* @__PURE__ */ icon("Sun", ph.Sun_regular, "line");
export const Table2 = /* @__PURE__ */ icon("Table2", ph.Table_regular, "line");
export const TextCursorInput = /* @__PURE__ */ icon("TextCursorInput", ph.Textbox_regular, "line");
export const Trash2 = /* @__PURE__ */ icon("Trash2", ph.Trash_regular, "line");
export const TriangleAlert = /* @__PURE__ */ icon("TriangleAlert", ph.Warning_regular, "line");
export const Twitter = /* @__PURE__ */ icon("Twitter", ph.TwitterLogo_regular, "line");
export const Type = /* @__PURE__ */ icon("Type", ph.TextT_regular, "line");
export const Unlink = /* @__PURE__ */ icon("Unlink", ph.LinkBreak_regular, "line");
export const Upload = /* @__PURE__ */ icon("Upload", ph.UploadSimple_regular, "line");
export const User = /* @__PURE__ */ icon("User", ph.User_regular, "line");
export const UserCog = /* @__PURE__ */ icon("UserCog", ph.UserGear_regular, "line");
export const UserMinus = /* @__PURE__ */ icon("UserMinus", ph.UserMinus_regular, "line");
export const UserPlus = /* @__PURE__ */ icon("UserPlus", ph.UserPlus_regular, "line");
export const Users = /* @__PURE__ */ icon("Users", ph.Users_regular, "line");
export const Video = /* @__PURE__ */ icon("Video", ph.Video_regular, "line");
export const Wand2 = /* @__PURE__ */ icon("Wand2", ph.MagicWand_regular, "line");
export const WifiOff = /* @__PURE__ */ icon("WifiOff", ph.WifiSlash_regular, "line");
export const WindowsLogo = /* @__PURE__ */ icon("WindowsLogo", ph.WindowsLogo_fill);
export const Workflow = /* @__PURE__ */ icon("Workflow", ph.FlowArrow_regular, "line");
export const WrapText = /* @__PURE__ */ icon("WrapText", custom.wrapText);
export const X = /* @__PURE__ */ icon("X", ph.X_regular, "line");
export const Youtube = /* @__PURE__ */ icon("Youtube", ph.YoutubeLogo_regular, "line");
export const Zap = /* @__PURE__ */ icon("Zap", ph.Lightning_regular, "line");
export const ZoomIn = /* @__PURE__ */ icon("ZoomIn", ph.MagnifyingGlassPlus_regular, "line");
export const ZoomOut = /* @__PURE__ */ icon("ZoomOut", ph.MagnifyingGlassMinus_regular, "line");

export const Archive = /* @__PURE__ */ icon("Archive", ph.Archive_regular, "line");
export const Sparkles = /* @__PURE__ */ icon("Sparkles", ph.Sparkle_regular, "line");
export const Tag = /* @__PURE__ */ icon("Tag", ph.Tag_regular, "line");
export const KeyRound = /* @__PURE__ */ icon("KeyRound", ph.Key_regular, "line");
export const Play = /* @__PURE__ */ icon("Play", ph.Play_regular, "line");
export const Plug = /* @__PURE__ */ icon("Plug", ph.PlugsConnected_regular, "line");
export const RotateCw = /* @__PURE__ */ icon("RotateCw", ph.ArrowClockwise_regular, "line");
export const SendHorizontal = /* @__PURE__ */ icon(
  "SendHorizontal",
  ph.PaperPlaneTilt_regular,
  "line",
);
export const Webhook = /* @__PURE__ */ icon("Webhook", ph.WebhooksLogo_regular, "line");
export const Wrench = /* @__PURE__ */ icon("Wrench", ph.Wrench_regular, "line");

// ---------------------------------------------------------------------------------------------
// Lucide fallback: names with no good match in the set above. Add new names here, sorted,
// when the set above has nothing that fits.
export { MapPinOff } from "lucide-react";
export const Target = /* @__PURE__ */ icon("Target", ph.Target_regular, "line");
