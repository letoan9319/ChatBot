## Hàm số là gì

Hàm số $f$ từ tập $X \subseteq \mathbb{R}$ vào $\mathbb{R}$ là một quy tắc gán cho mỗi $x \in X$ **đúng một** giá trị $y = f(x)$.

- **Tập xác định** $D_f$: tập các giá trị $x$ làm biểu thức $f(x)$ có nghĩa.
- **Tập giá trị** $E_f = \{ f(x) : x \in D_f \}$: tập mọi giá trị hàm số nhận được.
- **Đồ thị**: tập các điểm $(x, f(x))$ trên mặt phẳng tọa độ.

Khi tìm tập xác định, kiểm tra lần lượt các điều kiện:

- Mẫu số khác $0$.
- Biểu thức dưới căn bậc chẵn không âm.
- Biểu thức trong $\ln$ hoặc $\log_a$ dương.
- Với $\tan x$ cần $\cos x \neq 0$; với $\arcsin x$, $\arccos x$ cần $-1 \le x \le 1$.

## Ví dụ 1: tập xác định và tập giá trị

Xét $f(x) = \sqrt{4 - x^2}$.

1. Điều kiện: $4 - x^2 \ge 0 \iff -2 \le x \le 2$, nên $D_f = [-2, 2]$.
2. Khi $x \in [-2, 2]$ thì $0 \le 4 - x^2 \le 4$, do đó $0 \le f(x) \le 2$. Vậy $E_f = [0, 2]$.
3. Từ $y = \sqrt{4 - x^2}$ suy ra $x^2 + y^2 = 4$ với $y \ge 0$: đồ thị là nửa trên của đường tròn tâm $O$, bán kính $2$.

## Ví dụ 2: hàm có nhiều điều kiện

Xét $g(x) = \ln(x - 1) + \dfrac{1}{x - 3}$. Cần đồng thời $x - 1 > 0$ và $x - 3 \neq 0$, nên

$$D_g = (1, 3) \cup (3, +\infty).$$

## Các hàm sơ cấp cơ bản

- $y = x^n$ với $n$ nguyên dương lẻ: xác định và nhận mọi giá trị trên $\mathbb{R}$.
- $y = a^x$ ($a > 0$, $a \neq 1$): tập xác định $\mathbb{R}$, tập giá trị $(0, +\infty)$.
- $y = \log_a x$: tập xác định $(0, +\infty)$, tập giá trị $\mathbb{R}$.
- $y = \sin x$, $y = \cos x$: tập xác định $\mathbb{R}$, tập giá trị $[-1, 1]$, tuần hoàn chu kỳ $2\pi$.
- $y = \arcsin x$: tập xác định $[-1, 1]$, tập giá trị $\left[-\frac{\pi}{2}, \frac{\pi}{2}\right]$.
- $y = \arctan x$: tập xác định $\mathbb{R}$, tập giá trị $\left(-\frac{\pi}{2}, \frac{\pi}{2}\right)$.

Một số tính chất cần nhận ra nhanh: hàm **chẵn** nếu $f(-x) = f(x)$ (đồ thị đối xứng qua trục $Oy$), hàm **lẻ** nếu $f(-x) = -f(x)$ (đối xứng qua gốc $O$), hàm **tuần hoàn** nếu $f(x + T) = f(x)$ với mọi $x$.

## Hàm hợp

Hàm hợp của $f$ và $g$ là $(f \circ g)(x) = f(g(x))$, xác định khi $x \in D_g$ và $g(x) \in D_f$.

Với $f(x) = x^2$ và $g(x) = x + 1$:

$$(f \circ g)(x) = (x + 1)^2, \qquad (g \circ f)(x) = x^2 + 1.$$

Hai kết quả khác nhau: nói chung $f \circ g \neq g \circ f$.

## Hàm ngược

Nếu $f$ là song ánh từ $D_f$ lên $E_f$ (mỗi $y \in E_f$ ứng với đúng một $x$) thì có hàm ngược $f^{-1}: E_f \to D_f$ với

$$f^{-1}(y) = x \iff f(x) = y.$$

Cách tìm: giải phương trình $y = f(x)$ theo $x$, rồi đổi tên biến. Đồ thị của $f$ và $f^{-1}$ đối xứng nhau qua đường thẳng $y = x$.

Ví dụ: với $f(x) = 2x + 3$, từ $y = 2x + 3$ suy ra $x = \dfrac{y - 3}{2}$, nên $f^{-1}(x) = \dfrac{x - 3}{2}$. Kiểm tra: $f\left(f^{-1}(x)\right) = 2 \cdot \dfrac{x - 3}{2} + 3 = x$.

Các cặp hàm ngược quen thuộc: $e^x$ và $\ln x$; $\sin x$ trên $\left[-\frac{\pi}{2}, \frac{\pi}{2}\right]$ và $\arcsin x$; $\tan x$ trên $\left(-\frac{\pi}{2}, \frac{\pi}{2}\right)$ và $\arctan x$.

## Lỗi thường gặp

- Chỉ xét một điều kiện khi tìm tập xác định, bỏ sót mẫu số hoặc căn thức.
- Nhầm $f^{-1}(x)$ (hàm ngược) với $\dfrac{1}{f(x)}$ (nghịch đảo giá trị).
- Tìm hàm ngược của hàm không đơn ánh, ví dụ $x^2$ trên $\mathbb{R}$. Cần thu hẹp miền, chẳng hạn $x \ge 0$, khi đó hàm ngược là $\sqrt{x}$.

## Tóm tắt

- Hàm số được xác định bởi quy tắc, tập xác định và tập giá trị.
- Hàm hợp $f(g(x))$ cần $g(x)$ nằm trong tập xác định của $f$.
- Hàm ngược chỉ tồn tại với song ánh; đồ thị đối xứng qua $y = x$.

## Câu hỏi kiểm tra

Câu 1: Tập xác định của $f(x) = \sqrt{x - 2} + \dfrac{1}{x - 5}$ là gì?
A. $[2, +\infty)$
B. $(2, 5)$
C. $[2, 5) \cup (5, +\infty)$
D. $(5, +\infty)$
Đáp án: C
Giải thích: Cần $x - 2 \ge 0$ và $x \neq 5$, nên $x \ge 2$ và bỏ đi điểm $x = 5$.

Câu 2: Cho $f(x) = x^2$ và $g(x) = x + 1$. Giá trị $(g \circ f)(2)$ là bao nhiêu?
A. $9$
B. $4$
C. $6$
D. $5$
Đáp án: D
Giải thích: $(g \circ f)(2) = g(f(2)) = g(4) = 5$. Đáp án $9$ là $(f \circ g)(2)$.

Câu 3: Hàm ngược của $f(x) = \dfrac{x - 1}{3}$ là hàm nào?
A. $f^{-1}(x) = 3x + 1$
B. $f^{-1}(x) = 3x - 1$
C. $f^{-1}(x) = \dfrac{x + 1}{3}$
D. $f^{-1}(x) = \dfrac{3}{x - 1}$
Đáp án: A
Giải thích: Từ $y = \dfrac{x - 1}{3}$ suy ra $x = 3y + 1$, đổi tên biến được $f^{-1}(x) = 3x + 1$.

Câu 4: Tập giá trị của hàm $y = \arctan x$ là gì?
A. $\mathbb{R}$
B. $\left(-\frac{\pi}{2}, \frac{\pi}{2}\right)$
C. $\left[-\frac{\pi}{2}, \frac{\pi}{2}\right]$
D. $(0, \pi)$
Đáp án: B
Giải thích: $\arctan x$ là hàm ngược của $\tan x$ trên khoảng mở $\left(-\frac{\pi}{2}, \frac{\pi}{2}\right)$, nên không đạt được hai đầu mút.
