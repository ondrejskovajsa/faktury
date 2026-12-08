# Faktury

Jednoduchá fakturace v prohlížeči: vyplníte odběratele a položky, faktura se ukládá a tiskne do PDF.

Běží na **https://faktury.ondrejskovajsa.cz**. Data se ukládají jen v prohlížeči (localStorage), nikam se neodesílají.

- QR platba (formát SPD 1.0), IBAN se dopočítá z čísla účtu včetně kontroly
- doplnění dodavatele i odběratele z ARES podle IČO
- plátce i neplátce DPH (sazby 21 / 12 / 0 %, rekapitulace DPH, DUZP)
- přehled faktur se stavem úhrady, kopie faktury, export CSV, záloha a obnova JSON
- bez sestavování: `index.html`, `style.css`, `app.js`, `qrcode.js` ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator), MIT)
