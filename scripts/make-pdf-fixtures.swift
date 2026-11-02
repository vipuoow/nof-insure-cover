// 시험용 PDF 두 개를 만든다 (지어낸 내용). 맥에서 한 번만: swift scripts/make-pdf-fixtures.swift
import PDFKit
import AppKit

func page(_ text: String) -> PDFPage {
  let size = NSSize(width: 595, height: 842)
  let data = NSMutableData()
  var box = CGRect(origin: .zero, size: size)
  let ctx = CGContext(consumer: CGDataConsumer(data: data)!, mediaBox: &box, nil)!
  ctx.beginPDFPage(nil)
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
  (text as NSString).draw(in: NSRect(x: 40, y: 40, width: 515, height: 760), withAttributes: [.font: NSFont.systemFont(ofSize: 12)])
  ctx.endPDFPage(); ctx.closePDF()
  return PDFDocument(data: data as Data)!.page(at: 0)!
}

let dir = "src/server/__fixtures__/"
let locked = PDFDocument()
locked.insert(page("청 약 서 무배당샘플어린이보험(Hi0000)\n보험기간 2025 년 03 월 26 일\n골절진단담보 20년납30세만기 30만원 216 1,836"), at: 0)
locked.insert(page("계약 전 알릴의무\n샘플 질문"), at: 1)
locked.insert(page("상품설명서\n샘플 설명"), at: 2)
locked.write(to: URL(fileURLWithPath: dir + "locked-sample.pdf"), withOptions: [.userPasswordOption: "900101", .ownerPasswordOption: "owner-sample"])

// 글자 없는 쪽(스캔본 흉내): 사각형 그림만
let size = NSSize(width: 595, height: 842)
let data = NSMutableData()
var box = CGRect(origin: .zero, size: size)
let ctx = CGContext(consumer: CGDataConsumer(data: data)!, mediaBox: &box, nil)!
ctx.beginPDFPage(nil); ctx.setFillColor(gray: 0.5, alpha: 1); ctx.fill(CGRect(x: 100, y: 100, width: 300, height: 400)); ctx.endPDFPage(); ctx.closePDF()
try! (data as Data).write(to: URL(fileURLWithPath: dir + "scan-sample.pdf"))
